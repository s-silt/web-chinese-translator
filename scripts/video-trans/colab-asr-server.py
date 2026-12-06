"""Run a local OpenAI-compatible caption service: python -B colab-asr-server.py

Install faster-whisper==1.2.1 first. CUDA mode on the Colab CUDA 13 image
also needs ctranslate2==4.9.2 and nvidia-cublas-cu12==12.9.3.13.
Use --device cpu for a local CPU. --model-dir /path/to/converted-whisper-base
uses an administrator-selected local multilingual CTranslate2 model, with
automatic language detection unless the client supplies a supported language.
The HTTP model alias remains whisper-1. --tunnel explicitly launches an installed
cloudflared and requires a random ASR_BEARER_TOKEN of at least 32 characters.
Configure the client with http://127.0.0.1:8000/v1 or the tunnel URL + /v1.
Only the bounded audio in the current request is retained during inference.
"""
import argparse
import ctypes
from email import policy
from email.parser import BytesParser
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.metadata as metadata
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
from urllib.parse import urlsplit


MODEL = "Systran/faster-whisper-base.en"
REVISION = "3d3d5dee26484f91867d81cb899cfcf72b96be6c"
RATE = 16000
MAX_BYTES = 4 * 1024 * 1024
MAX_SECONDS = 12
MIME = {"audio/wav": "wav", "audio/wave": "wav", "audio/x-wav": "wav", "audio/webm": "webm",
        "video/webm": "webm", "application/octet-stream": None}


class ClientError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def parse_form(content_type, body):
    if not content_type.lower().startswith("multipart/form-data;"):
        raise ClientError("Expected multipart/form-data", 415)
    msg = BytesParser(policy=policy.default).parsebytes(
        b"Content-Type: " + content_type.encode("ascii") + b"\r\nMIME-Version: 1.0\r\n\r\n" + body)
    if msg.defects or not msg.is_multipart():
        raise ClientError("Invalid multipart framing")
    fields, audio = {}, None
    for part in msg.iter_parts():
        name = part.get_param("name", header="content-disposition")
        if (part.defects or part.get_content_disposition() != "form-data" or part.is_multipart()
                or name not in {"file", "model", "response_format", "language"} or name in fields):
            raise ClientError("Invalid or repeated form field")
        data = part.get_payload(decode=True)
        fields[name] = None
        if name == "file":
            if not data or not part.get_filename():
                raise ClientError("Missing audio file")
            fmt = part.get_content_type()
            if fmt not in MIME:
                raise ClientError("Only WAV or WebM audio is supported", 415)
            if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
                container = "wav"
            elif data[:4] == bytes.fromhex("1a45dfa3"):
                container = "webm"
            else:
                raise ClientError("Unrecognized audio container", 415)
            if MIME[fmt] and container != MIME[fmt]:
                raise ClientError("Audio type does not match its container", 415)
            audio = data, container
        else:
            if len(data) > 100:
                raise ClientError("Oversized form field")
            fields[name] = data.decode("ascii")
    if not audio or fields.get("model") != "whisper-1" or fields.get("response_format", "json") != "json":
        raise ClientError("Expected file, model=whisper-1 and response_format=json")
    language = fields.get("language", "auto")
    if language != "auto" and not re.fullmatch(r"[a-z]{2,3}", language):
        raise ClientError("Expected an ISO language code or auto")
    return (*audio, None if language == "auto" else language)


def decode_clip(data, fmt):
    import av
    import numpy as np
    from av.audio.resampler import AudioResampler
    frames, samples = [], 0
    def collect(output):
        nonlocal samples
        for item in output:
            samples += item.samples
            if samples > MAX_SECONDS * RATE:
                raise ClientError("Audio clip exceeds the duration limit", 413)
            frames.append(item.to_ndarray().reshape(-1))
    try:
        with av.open(io.BytesIO(data), format=fmt) as source:
            if len(source.streams.audio) != 1 or len(source.streams) != 1:
                raise ClientError("Expected one audio stream")
            stream = source.streams.audio[0]
            if stream.duration and stream.time_base and float(stream.duration * stream.time_base) > MAX_SECONDS + 0.2:
                raise ClientError("Audio clip exceeds the duration limit", 413)
            resample = AudioResampler(format="flt", layout="mono", rate=RATE)
            for frame in source.decode(stream):
                if frame.sample_rate < 8000 or frame.sample_rate > 192000 or len(frame.layout.channels) > 8:
                    raise ClientError("Unsupported sample rate or channel count")
                frame.pts = None
                collect(resample.resample(frame))
            collect(resample.resample(None))
    except ClientError:
        raise
    except (ValueError, OSError, EOFError) as error:
        raise ClientError("Malformed audio file") from error
    if not frames or not samples:
        raise ClientError("Empty audio clip")
    array = np.concatenate(frames)
    if not np.isfinite(array).all():
        raise ClientError("Invalid PCM samples")
    return array


def load_model(device, model_dir):
    if device == "cuda":
        try:
            libs = metadata.distribution("nvidia-cublas-cu12").locate_file("nvidia/cublas/lib")
        except metadata.PackageNotFoundError:
            libs = None
        if os.name == "posix" and libs and (Path(libs) / "libcublas.so.12").is_file():
            for soname in ("libcublasLt.so.12", "libcublas.so.12"):
                ctypes.CDLL(str(Path(libs) / soname), mode=ctypes.RTLD_GLOBAL)
    from faster_whisper import WhisperModel
    from huggingface_hub import snapshot_download
    model_path = (str(model_dir) if model_dir else snapshot_download(
        MODEL, revision=REVISION, allow_patterns=["*.bin", "*.json", "*.txt"]))
    compute = "int8_float16" if device == "cuda" else "int8"
    model = WhisperModel(model_path, device=device, compute_type=compute, local_files_only=True, num_workers=1)
    if model.model.device != device:
        raise RuntimeError("Unexpected transcription device")
    return model


def transcribe(model, samples, language):
    import numpy as np
    if language and language not in model.supported_languages:
        raise ClientError("Language unsupported by the installed model")
    if float(np.max(np.abs(samples))) < 0.001:
        return ""
    effective_language = language or ("en" if model.supported_languages == ["en"] else None)
    segments, _ = model.transcribe(samples, language=effective_language, task="transcribe", beam_size=1,
                                   temperature=0.0, condition_on_previous_text=False, vad_filter=True)
    return " ".join(s.text.strip() for s in segments).strip()


class LocalServer(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 8

    def __init__(self, port, model, token):
        super().__init__(("127.0.0.1", port), Handler)
        self.model, self.token = model, token
        self.work = threading.Lock()
        self.slots = threading.BoundedSemaphore(6)

    def process_request(self, sock, addr):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(sock)
            return
        sock.settimeout(15)
        try:
            super().process_request(sock, addr)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, sock, addr):
        try:
            super().process_request_thread(sock, addr)
        finally:
            self.slots.release()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass  # Request headers, media and transcripts are not logged.

    def reply(self, code, value):
        data = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def authorize(self):
        token = self.server.token
        if token and not hmac.compare_digest(self.headers.get("Authorization", "").encode(), b"Bearer " + token):
            raise ClientError("Unauthorized", 401)
        if not token:
            if urlsplit("//" + self.headers.get("Host", "")).hostname not in ("localhost", "127.0.0.1"):
                raise ClientError("Invalid local host", 403)
            origin = self.headers.get("Origin")
            if origin and urlsplit(origin).scheme not in ("chrome-extension", "moz-extension", "extension"):
                raise ClientError("Unexpected browser origin", 403)

    def do_GET(self):
        try:
            self.authorize()
            if self.path != "/health":
                raise ClientError("Not found", 404)
            self.reply(200, {"ok": True})
        except ClientError as err:
            self.reply(err.status, {"error": {"message": str(err)}})

    def do_POST(self):
        try:
            self.authorize()
            if self.path != "/v1/audio/transcriptions":
                raise ClientError("Not found", 404)
            lengths = self.headers.get_all("Content-Length") or []
            if len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,9}", lengths[0]) or self.headers.get("Transfer-Encoding"):
                raise ClientError("A single Content-Length is required", 411)
            size = int(lengths[0])
            if not 0 < size <= MAX_BYTES:
                raise ClientError("Invalid upload size", 413)
            if not self.server.work.acquire(blocking=False):
                raise ClientError("Transcriber is busy", 429)
            try:
                body = self.rfile.read(size)
                if len(body) != size:
                    raise ClientError("Incomplete upload")
                audio, fmt, language = parse_form(self.headers.get("Content-Type", ""), body)
                text = transcribe(self.server.model, decode_clip(audio, fmt), language)
            finally:
                self.server.work.release()
            self.reply(200, {"text": text})
        except ClientError as err:
            self.reply(err.status, {"error": {"message": str(err)}})
        except (ValueError, UnicodeError):
            self.reply(400, {"error": {"message": "Malformed request"}})
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            return
        except Exception:
            self.reply(500, {"error": {"message": "Transcription failed"}})


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--device", choices=["cpu", "cuda"], default="cuda")
    cli.add_argument("--port", type=int, default=8000)
    cli.add_argument("--model-dir", type=Path, help="existing local CTranslate2 Whisper directory (no remote model IDs)")
    cli.add_argument("--tunnel", action="store_true", help="explicitly expose this service via cloudflared")
    args = cli.parse_args()
    if not 1 <= args.port <= 65535:
        cli.error("Invalid port")
    token = os.environ.get("ASR_BEARER_TOKEN", "")
    if token and not re.fullmatch(r"[!-~]{1,512}", token):
        cli.error("ASR_BEARER_TOKEN must contain only printable non-space ASCII characters")
    if args.tunnel and (len(token) < 32 or not shutil.which("cloudflared")):
        cli.error("--tunnel requires an installed cloudflared and a random 32+ character ASR_BEARER_TOKEN")
    if args.model_dir is not None:
        args.model_dir = args.model_dir.expanduser().resolve()
        if not all((args.model_dir / f).is_file() for f in ("model.bin", "config.json", "tokenizer.json")):
            cli.error("--model-dir requires an existing converted model with model.bin, config.json and tokenizer.json")
    model_label = args.model_dir.name if args.model_dir is not None else MODEL + "@" + REVISION[:12]
    with LocalServer(args.port, load_model(args.device, args.model_dir), token.encode()) as server:
        tunnel = None
        try:
            if args.tunnel:
                tunnel_env = {k: v for k, v in os.environ.items() if k != "ASR_BEARER_TOKEN"}
                tunnel = subprocess.Popen(["cloudflared", "tunnel", "--url", f"http://127.0.0.1:{args.port}"], env=tunnel_env)
            print(f"Ready on http://127.0.0.1:{args.port}/v1 ({args.device}, {model_label})", flush=True)
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if tunnel:
                tunnel.terminate()
                try:
                    tunnel.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    tunnel.kill()
                    tunnel.wait()


if __name__ == "__main__":
    main()
