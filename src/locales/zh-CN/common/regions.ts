import type { PageDictionary } from '../../../core/types'
/**
 * 国家/地区、美国州与属地、加拿大省与地区：联系销售、企业试用、账单地址等表单的下拉选项（页面类型 common，全站生效）。
 * 不收录：有歧义的同名地名（Georgia 既是国家又是美国州）；常见人名同形的国名（Chad、Jordan），避免误译用户显示名。
 * 港澳台按国内规范写作“中国香港”“中国澳门”“中国台湾”。
 */
export default {
  static: {
    // 国家/地区（CLDR 简称：联系销售、企业试用等表单）
    Afghanistan: '阿富汗', 'Åland Islands': '奥兰群岛', Albania: '阿尔巴尼亚', Algeria: '阿尔及利亚', 'American Samoa': '美属萨摩亚', Andorra: '安道尔', Angola: '安哥拉', Anguilla: '安圭拉', Antarctica: '南极洲', 'Antigua & Barbuda': '安提瓜和巴布达',
    Argentina: '阿根廷', Armenia: '亚美尼亚', Aruba: '阿鲁巴', Australia: '澳大利亚', Austria: '奥地利', Azerbaijan: '阿塞拜疆', Bahamas: '巴哈马', Bahrain: '巴林', Bangladesh: '孟加拉国', Barbados: '巴巴多斯', Belarus: '白俄罗斯', Belgium: '比利时',
    Belize: '伯利兹', Benin: '贝宁', Bermuda: '百慕大', Bhutan: '不丹', Bolivia: '玻利维亚', 'Bosnia & Herzegovina': '波斯尼亚和黑塞哥维那', Botswana: '博茨瓦纳', 'Bouvet Island': '布韦岛', Brazil: '巴西', 'British Indian Ocean Territory': '英属印度洋领地',
    'British Virgin Islands': '英属维尔京群岛', Brunei: '文莱', Bulgaria: '保加利亚', 'Burkina Faso': '布基纳法索', Burundi: '布隆迪', Cambodia: '柬埔寨', Cameroon: '喀麦隆', Canada: '加拿大', 'Cape Verde': '佛得角', 'Caribbean Netherlands': '荷属加勒比区',
    'Cayman Islands': '开曼群岛', 'Central African Republic': '中非共和国', Chile: '智利', China: '中国', 'Christmas Island': '圣诞岛', 'Cocos (Keeling) Islands': '科科斯（基林）群岛', Colombia: '哥伦比亚', Comoros: '科摩罗',
    'Congo - Brazzaville': '刚果共和国', 'Congo - Kinshasa': '刚果民主共和国', 'Cook Islands': '库克群岛', 'Costa Rica': '哥斯达黎加', 'Côte d’Ivoire': '科特迪瓦', Croatia: '克罗地亚', Cuba: '古巴',
    Curaçao: '库拉索',
    Cyprus: '塞浦路斯', Czechia: '捷克', Denmark: '丹麦', Djibouti: '吉布提', Dominica: '多米尼克', 'Dominican Republic': '多米尼加共和国', Ecuador: '厄瓜多尔', Egypt: '埃及', 'El Salvador': '萨尔瓦多', 'Equatorial Guinea': '赤道几内亚', Eritrea: '厄立特里亚',
    Estonia: '爱沙尼亚', Eswatini: '斯威士兰', Ethiopia: '埃塞俄比亚', 'Falkland Islands': '福克兰群岛', 'Falkland Islands (Islas Malvinas)': '福克兰群岛（马尔维纳斯群岛）', 'Faroe Islands': '法罗群岛', Fiji: '斐济', Finland: '芬兰', France: '法国',
    'French Guiana': '法属圭亚那', 'French Polynesia': '法属波利尼西亚', 'French Southern Territories': '法属南部领地', Gabon: '加蓬', Gambia: '冈比亚', Germany: '德国', Ghana: '加纳', Gibraltar: '直布罗陀', Greece: '希腊', Greenland: '格陵兰',
    Grenada: '格林纳达', Guadeloupe: '瓜德罗普', Guam: '关岛', Guatemala: '危地马拉', Guernsey: '根西岛', Guinea: '几内亚', 'Guinea-Bissau': '几内亚比绍', Guyana: '圭亚那', Haiti: '海地', 'Heard & McDonald Islands': '赫德岛和麦克唐纳群岛', Honduras: '洪都拉斯',
    'Hong Kong': '中国香港', 'Hong Kong SAR China': '中国香港特别行政区', Hungary: '匈牙利', Iceland: '冰岛', India: '印度', Indonesia: '印度尼西亚', Iran: '伊朗', Iraq: '伊拉克', Ireland: '爱尔兰', 'Isle of Man': '马恩岛', Israel: '以色列', Italy: '意大利',
    Jamaica: '牙买加', Japan: '日本', Jersey: '泽西岛', Kazakhstan: '哈萨克斯坦', Kenya: '肯尼亚', Kiribati: '基里巴斯', Kosovo: '科索沃', Kuwait: '科威特', Kyrgyzstan: '吉尔吉斯斯坦', Laos: '老挝', Latvia: '拉脱维亚', Lebanon: '黎巴嫩', Lesotho: '莱索托',
    Liberia: '利比里亚', Libya: '利比亚', Liechtenstein: '列支敦士登', Lithuania: '立陶宛', Luxembourg: '卢森堡', Macao: '中国澳门', 'Macao SAR China': '中国澳门特别行政区', Madagascar: '马达加斯加', Malawi: '马拉维', Malaysia: '马来西亚', Maldives: '马尔代夫',
    Mali: '马里', Malta: '马耳他', 'Marshall Islands': '马绍尔群岛', Martinique: '马提尼克', Mauritania: '毛里塔尼亚', Mauritius: '毛里求斯', Mayotte: '马约特', Mexico: '墨西哥', Micronesia: '密克罗尼西亚', Moldova: '摩尔多瓦', Monaco: '摩纳哥', Mongolia: '蒙古',
    Montenegro: '黑山', Montserrat: '蒙特塞拉特', Morocco: '摩洛哥', Mozambique: '莫桑比克', 'Myanmar (Burma)': '缅甸', Namibia: '纳米比亚', Nauru: '瑙鲁', Nepal: '尼泊尔', Netherlands: '荷兰', 'New Caledonia': '新喀里多尼亚', 'New Zealand': '新西兰',
    Nicaragua: '尼加拉瓜', Niger: '尼日尔', Nigeria: '尼日利亚', Niue: '纽埃', 'Norfolk Island': '诺福克岛', 'North Korea': '朝鲜', 'North Macedonia': '北马其顿', 'Northern Mariana Islands': '北马里亚纳群岛', Norway: '挪威', Oman: '阿曼',
    Pakistan: '巴基斯坦', Palau: '帕劳', Palestine: '巴勒斯坦', 'Palestinian Territories': '巴勒斯坦领土', Panama: '巴拿马', 'Papua New Guinea': '巴布亚新几内亚', Paraguay: '巴拉圭', Peru: '秘鲁', Philippines: '菲律宾', 'Pitcairn Islands': '皮特凯恩群岛',
    Poland: '波兰', Portugal: '葡萄牙', 'Puerto Rico': '波多黎各', Qatar: '卡塔尔',
    Réunion: '留尼汪',
    Romania: '罗马尼亚', Russia: '俄罗斯', Rwanda: '卢旺达', Samoa: '萨摩亚', 'San Marino': '圣马力诺', 'São Tomé & Príncipe': '圣多美和普林西比', 'Saudi Arabia': '沙特阿拉伯', Senegal: '塞内加尔', Serbia: '塞尔维亚', Seychelles: '塞舌尔',
    'Sierra Leone': '塞拉利昂', Singapore: '新加坡', 'Sint Maarten': '荷属圣马丁', Slovakia: '斯洛伐克', Slovenia: '斯洛文尼亚', 'Solomon Islands': '所罗门群岛', Somalia: '索马里', 'South Africa': '南非',
    'South Georgia & South Sandwich Islands': '南乔治亚和南桑威奇群岛', 'South Korea': '韩国', 'South Sudan': '南苏丹', Spain: '西班牙', 'Sri Lanka': '斯里兰卡', 'St. Barthélemy': '圣巴泰勒米', 'St. Helena': '圣赫勒拿', 'St. Kitts & Nevis': '圣基茨和尼维斯',
    'St. Lucia': '圣卢西亚', 'St. Martin': '法属圣马丁', 'St. Pierre & Miquelon': '圣皮埃尔和密克隆群岛', 'St. Vincent & Grenadines': '圣文森特和格林纳丁斯', Sudan: '苏丹', Suriname: '苏里南', 'Svalbard & Jan Mayen': '斯瓦尔巴和扬马延', Sweden: '瑞典',
    Switzerland: '瑞士', Syria: '叙利亚', Taiwan: '中国台湾', Tajikistan: '塔吉克斯坦', Tanzania: '坦桑尼亚', Thailand: '泰国', 'Timor-Leste': '东帝汶', Togo: '多哥', Tokelau: '托克劳', Tonga: '汤加', 'Trinidad & Tobago': '特立尼达和多巴哥', Tunisia: '突尼斯',
    Türkiye: '土耳其',
    Turkmenistan: '土库曼斯坦', 'Turks & Caicos Islands': '特克斯和凯科斯群岛', Tuvalu: '图瓦卢', 'U.S. Outlying Islands': '美国本土外小岛屿', 'U.S. Virgin Islands': '美属维尔京群岛', Uganda: '乌干达', Ukraine: '乌克兰', 'United Arab Emirates': '阿拉伯联合酋长国',
    'United Kingdom': '英国', 'United States': '美国', Uruguay: '乌拉圭', Uzbekistan: '乌兹别克斯坦', Vanuatu: '瓦努阿图', 'Vatican City': '梵蒂冈', Venezuela: '委内瑞拉', Vietnam: '越南', 'Wallis & Futuna': '瓦利斯和富图纳', 'Western Sahara': '西撒哈拉',
    Yemen: '也门', Zambia: '赞比亚', Zimbabwe: '津巴布韦',
    // 国家/地区（账单地址表单的另一套名称）
    'Antigua and Barbuda': '安提瓜和巴布达', 'Bonaire, Sint Eustatius and Saba': '博奈尔、圣尤斯特歇斯和萨巴', 'Bosnia and Herzegovina': '波斯尼亚和黑塞哥维那', 'Brunei Darussalam': '文莱', 'Congo (Brazzaville)': '刚果共和国', 'Congo (Kinshasa)': '刚果民主共和国',
    'Czech Republic': '捷克', "Côte d'Ivoire": '科特迪瓦', 'French Southern Lands': '法属南部领地', 'Heard and McDonald Islands': '赫德岛和麦克唐纳群岛', 'Korea, South': '韩国', 'Korea, North': '朝鲜', Macau: '中国澳门', Macedonia: '马其顿',
    Myanmar: '缅甸', Pitcairn: '皮特凯恩群岛', Reunion: '留尼汪', 'Russian Federation': '俄罗斯联邦', 'Saint Barthélemy': '圣巴泰勒米', 'Saint Helena': '圣赫勒拿', 'Saint Kitts and Nevis': '圣基茨和尼维斯', 'Saint Lucia': '圣卢西亚',
    'Saint Martin (French part)': '法属圣马丁', 'Saint Pierre and Miquelon': '圣皮埃尔和密克隆群岛', 'Saint Vincent and the Grenadines': '圣文森特和格林纳丁斯', 'Sao Tome and Principe': '圣多美和普林西比', 'Sint Maarten (Dutch part)': '荷属圣马丁',
    'South Georgia and South Sandwich Islands': '南乔治亚和南桑威奇群岛', 'Svalbard and Jan Mayen Islands': '斯瓦尔巴和扬马延', Swaziland: '斯威士兰', 'Trinidad and Tobago': '特立尼达和多巴哥', 'Turks and Caicos Islands': '特克斯和凯科斯群岛',
    'United States Minor Outlying Islands': '美国本土外小岛屿', 'United States of America': '美国', 'Virgin Islands, British': '英属维尔京群岛', 'Virgin Islands, U.S.': '美属维尔京群岛', 'Wallis and Futuna Islands': '瓦利斯和富图纳',
    Åland: '奥兰群岛',
    // 美国州与属地（Georgia 有歧义，不收）
    Alabama: '亚拉巴马州', Alaska: '阿拉斯加州', Arizona: '亚利桑那州', Arkansas: '阿肯色州', California: '加利福尼亚州', Colorado: '科罗拉多州', Connecticut: '康涅狄格州', Delaware: '特拉华州', 'District of Columbia': '哥伦比亚特区', Florida: '佛罗里达州',
    Hawaii: '夏威夷州', Idaho: '爱达荷州', Illinois: '伊利诺伊州', Indiana: '印第安纳州', Iowa: '艾奥瓦州', Kansas: '堪萨斯州', Kentucky: '肯塔基州', Louisiana: '路易斯安那州', Maine: '缅因州', Maryland: '马里兰州', Massachusetts: '马萨诸塞州', Michigan: '密歇根州',
    Minnesota: '明尼苏达州', Mississippi: '密西西比州', Missouri: '密苏里州', Montana: '蒙大拿州', Nebraska: '内布拉斯加州', Nevada: '内华达州', 'New Hampshire': '新罕布什尔州', 'New Jersey': '新泽西州', 'New Mexico': '新墨西哥州', 'New York': '纽约州',
    'North Carolina': '北卡罗来纳州', 'North Dakota': '北达科他州', Ohio: '俄亥俄州', Oklahoma: '俄克拉何马州', Oregon: '俄勒冈州', Pennsylvania: '宾夕法尼亚州', 'Rhode Island': '罗得岛州', 'South Carolina': '南卡罗来纳州', 'South Dakota': '南达科他州',
    Tennessee: '田纳西州', Texas: '得克萨斯州', Utah: '犹他州', Vermont: '佛蒙特州', Virginia: '弗吉尼亚州', Washington: '华盛顿州', 'Washington DC': '华盛顿哥伦比亚特区', 'West Virginia': '西弗吉尼亚州', Wisconsin: '威斯康星州', Wyoming: '怀俄明州',
    'Armed Forces': '武装部队', 'Armed Forces Americas': '美洲武装部队', 'Armed Forces Europe': '欧洲武装部队', 'Armed Forces Pacific': '太平洋武装部队',
    // 加拿大省与地区
    Alberta: '艾伯塔省', 'British Columbia': '不列颠哥伦比亚省', Manitoba: '马尼托巴省', 'New Brunswick': '新不伦瑞克省', 'Newfoundland and Labrador': '纽芬兰与拉布拉多省', 'Northwest Territories': '西北地区', 'Nova Scotia': '新斯科舍省', Nunavut: '努纳武特地区',
    Ontario: '安大略省', 'Prince Edward Island': '爱德华王子岛省', Quebec: '魁北克省', Saskatchewan: '萨斯喀彻温省', Yukon: '育空地区',
  },
} satisfies PageDictionary
