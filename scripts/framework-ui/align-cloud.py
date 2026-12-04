"""Start an allowlisted GPU job from a packet uploaded to /content/wct-framework-align.zip.
The archive must contain align.py, align-model.py and packet.json. Run via colab exec -f. Results
are /content/wct-framework-terms/alignment/<input hash>/predictions.json and align.json.
"""
import hashlib
import json
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile

root = Path('/content/wct-framework-terms/alignment')
with ZipFile('/content/wct-framework-align.zip') as z:
    if set(z.namelist()) != {'packet.json','align.py','align-model.py'}:
        raise ValueError('Unexpected alignment packet files')
    raw=z.read('packet.json')
    if not json.loads(raw)['rows']:
        raise ValueError('Empty alignment packet')
    job=root/hashlib.sha256(raw).hexdigest()[:16]
    (job/'scripts/colab-opt').mkdir(parents=True, exist_ok=True)
    (job/'scripts/framework-ui').mkdir(exist_ok=True)
    (job/'packet.json').write_bytes(raw)
    (job/'scripts/colab-opt/align.py').write_bytes(z.read('align.py'))
    (job/'scripts/framework-ui/align-model.py').write_bytes(z.read('align-model.py'))
driver = """
from pathlib import Path
import json,subprocess,sys,time
t=time.monotonic()
code=subprocess.run([sys.executable,'scripts/framework-ui/align-model.py','packet.json','predictions.json','--batch','8']).returncode
Path('align.json').write_text(json.dumps({'exit':code,'seconds':time.monotonic()-t}))
sys.exit(code)
"""
if (job/'predictions.json').exists():
    print('Result present',job)
else:
    with (job/'align.log').open('w') as log:
        task=subprocess.Popen([sys.executable,'-c',driver],cwd=job,stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
    print(job, 'pid',task.pid)
