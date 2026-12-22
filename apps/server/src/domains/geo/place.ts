/**
 * Русское название места землетрясения по строке USGS.
 *
 * Строка `place` у USGS — английская фраза вида «295 km ESE of Attu Station,
 * Alaska», «Fiji region», «Off the coast of Aisen, Chile». Функция placeLabel
 * переводит шаблон и известные названия (страны, штаты и территории США,
 * провинции Канады, штаты Мексики, частые регионы и моря); незнакомое название
 * до запятой перекладывается латиницей в кириллицу по правилам английского
 * и испано-португальского чтения («Tosya → Тосья», «Attu Station →
 * Атту-Стейшн»), чтобы на экране не оставалось латиницы. Страна и регион после
 * запятой — только по словарю. Ничего не узнавшая фраза возвращается без
 * изменений — сырые данные не теряются.
 *
 * Здесь же — правило поиска по месту: вопрос «в Японии» совпадает с названием
 * «Япония» по началу слова, поэтому поиск работает и по-русски, и по исходной
 * строке. Функции чистые, без базы и React — их покрывает place.test.ts.
 */

// ---------- Словарь названий ----------

/**
 * Известные названия: ключ — нижний регистр исходника, значение — русское
 * название. Города и посёлки не переводятся, поэтому в словаре только страны,
 * административные регионы и акватории. Наружу отдаётся для тестов словаря.
 */
const PLACES: Readonly<Record<string, string>> = {
  // Страны.
  afghanistan: 'Афганистан',
  albania: 'Албания',
  algeria: 'Алжир',
  andorra: 'Андорра',
  angola: 'Ангола',
  'antigua and barbuda': 'Антигуа и Барбуда',
  argentina: 'Аргентина',
  armenia: 'Армения',
  australia: 'Австралия',
  austria: 'Австрия',
  azerbaijan: 'Азербайджан',
  bahamas: 'Багамы',
  'the bahamas': 'Багамы',
  bahrain: 'Бахрейн',
  bangladesh: 'Бангладеш',
  barbados: 'Барбадос',
  belarus: 'Беларусь',
  belgium: 'Бельгия',
  belize: 'Белиз',
  benin: 'Бенин',
  bhutan: 'Бутан',
  bolivia: 'Боливия',
  'bosnia and herzegovina': 'Босния и Герцеговина',
  botswana: 'Ботсвана',
  brazil: 'Бразилия',
  brunei: 'Бруней',
  bulgaria: 'Болгария',
  'burkina faso': 'Буркина-Фасо',
  burundi: 'Бурунди',
  cambodia: 'Камбоджа',
  cameroon: 'Камерун',
  canada: 'Канада',
  'cape verde': 'Кабо-Верде',
  'cabo verde': 'Кабо-Верде',
  'central african republic': 'Центральноафриканская Республика',
  chad: 'Чад',
  chile: 'Чили',
  china: 'Китай',
  colombia: 'Колумбия',
  comoros: 'Коморы',
  congo: 'Конго',
  'democratic republic of the congo': 'ДР Конго',
  'costa rica': 'Коста-Рика',
  croatia: 'Хорватия',
  cuba: 'Куба',
  cyprus: 'Кипр',
  'czech republic': 'Чехия',
  denmark: 'Дания',
  djibouti: 'Джибути',
  dominica: 'Доминика',
  'dominican republic': 'Доминиканская Республика',
  ecuador: 'Эквадор',
  egypt: 'Египет',
  'el salvador': 'Сальвадор',
  'equatorial guinea': 'Экваториальная Гвинея',
  eritrea: 'Эритрея',
  estonia: 'Эстония',
  eswatini: 'Эсватини',
  ethiopia: 'Эфиопия',
  fiji: 'Фиджи',
  finland: 'Финляндия',
  france: 'Франция',
  gabon: 'Габон',
  gambia: 'Гамбия',
  georgia: 'Джорджия',
  germany: 'Германия',
  ghana: 'Гана',
  greece: 'Греция',
  grenada: 'Гренада',
  guatemala: 'Гватемала',
  guinea: 'Гвинея',
  'guinea-bissau': 'Гвинея-Бисау',
  guyana: 'Гайана',
  haiti: 'Гаити',
  honduras: 'Гондурас',
  hungary: 'Венгрия',
  iceland: 'Исландия',
  india: 'Индия',
  indonesia: 'Индонезия',
  iran: 'Иран',
  iraq: 'Ирак',
  ireland: 'Ирландия',
  israel: 'Израиль',
  italy: 'Италия',
  'ivory coast': 'Кот-д’Ивуар',
  "cote d'ivoire": 'Кот-д’Ивуар',
  jamaica: 'Ямайка',
  japan: 'Япония',
  jordan: 'Иордания',
  kazakhstan: 'Казахстан',
  kenya: 'Кения',
  kiribati: 'Кирибати',
  kuwait: 'Кувейт',
  kyrgyzstan: 'Киргизия',
  laos: 'Лаос',
  latvia: 'Латвия',
  lebanon: 'Ливан',
  lesotho: 'Лесото',
  liberia: 'Либерия',
  libya: 'Ливия',
  liechtenstein: 'Лихтенштейн',
  lithuania: 'Литва',
  luxembourg: 'Люксембург',
  madagascar: 'Мадагаскар',
  malawi: 'Малави',
  malaysia: 'Малайзия',
  maldives: 'Мальдивы',
  mali: 'Мали',
  malta: 'Мальта',
  'marshall islands': 'Маршалловы Острова',
  mauritania: 'Мавритания',
  mauritius: 'Маврикий',
  mexico: 'Мексика',
  micronesia: 'Микронезия',
  moldova: 'Молдавия',
  monaco: 'Монако',
  mongolia: 'Монголия',
  montenegro: 'Черногория',
  morocco: 'Марокко',
  mozambique: 'Мозамбик',
  myanmar: 'Мьянма',
  namibia: 'Намибия',
  nauru: 'Науру',
  nepal: 'Непал',
  netherlands: 'Нидерланды',
  'new zealand': 'Новая Зеландия',
  nicaragua: 'Никарагуа',
  niger: 'Нигер',
  nigeria: 'Нигерия',
  'north korea': 'Северная Корея',
  'north macedonia': 'Северная Македония',
  norway: 'Норвегия',
  oman: 'Оман',
  pakistan: 'Пакистан',
  palau: 'Палау',
  palestine: 'Палестина',
  panama: 'Панама',
  'papua new guinea': 'Папуа — Новая Гвинея',
  paraguay: 'Парагвай',
  peru: 'Перу',
  philippines: 'Филиппины',
  poland: 'Польша',
  portugal: 'Португалия',
  qatar: 'Катар',
  romania: 'Румыния',
  russia: 'Россия',
  rwanda: 'Руанда',
  'saint kitts and nevis': 'Сент-Китс и Невис',
  'saint lucia': 'Сент-Люсия',
  'saint vincent and the grenadines': 'Сент-Винсент и Гренадины',
  samoa: 'Самоа',
  'san marino': 'Сан-Марино',
  'sao tome and principe': 'Сан-Томе и Принсипи',
  'saudi arabia': 'Саудовская Аравия',
  senegal: 'Сенегал',
  serbia: 'Сербия',
  seychelles: 'Сейшелы',
  'sierra leone': 'Сьерра-Леоне',
  singapore: 'Сингапур',
  slovakia: 'Словакия',
  slovenia: 'Словения',
  'solomon islands': 'Соломоновы Острова',
  somalia: 'Сомали',
  'south africa': 'ЮАР',
  'south korea': 'Южная Корея',
  'south sudan': 'Южный Судан',
  spain: 'Испания',
  'sri lanka': 'Шри-Ланка',
  sudan: 'Судан',
  suriname: 'Суринам',
  sweden: 'Швеция',
  switzerland: 'Швейцария',
  syria: 'Сирия',
  taiwan: 'Тайвань',
  tajikistan: 'Таджикистан',
  tanzania: 'Танзания',
  thailand: 'Таиланд',
  'timor leste': 'Тимор-Лесте',
  'east timor': 'Тимор-Лесте',
  togo: 'Того',
  tonga: 'Тонга',
  'trinidad and tobago': 'Тринидад и Тобаго',
  tunisia: 'Тунис',
  turkey: 'Турция',
  turkmenistan: 'Туркменистан',
  tuvalu: 'Тувалу',
  uganda: 'Уганда',
  ukraine: 'Украина',
  'united arab emirates': 'ОАЭ',
  'united kingdom': 'Великобритания',
  'united states': 'США',
  'united states of america': 'США',
  usa: 'США',
  uruguay: 'Уругвай',
  uzbekistan: 'Узбекистан',
  vanuatu: 'Вануату',
  'vatican city': 'Ватикан',
  venezuela: 'Венесуэла',
  vietnam: 'Вьетнам',
  yemen: 'Йемен',
  zambia: 'Замбия',
  zimbabwe: 'Зимбабве',
  // Штаты, территории и сокращения США.
  alabama: 'Алабама',
  alaska: 'Аляска',
  arizona: 'Аризона',
  arkansas: 'Арканзас',
  california: 'Калифорния',
  colorado: 'Колорадо',
  connecticut: 'Коннектикут',
  delaware: 'Делавэр',
  florida: 'Флорида',
  hawaii: 'Гавайи',
  idaho: 'Айдахо',
  illinois: 'Иллинойс',
  indiana: 'Индиана',
  iowa: 'Айова',
  kansas: 'Канзас',
  kentucky: 'Кентукки',
  louisiana: 'Луизиана',
  maine: 'Мэн',
  maryland: 'Мэриленд',
  massachusetts: 'Массачусетс',
  michigan: 'Мичиган',
  minnesota: 'Миннесота',
  mississippi: 'Миссисипи',
  missouri: 'Миссури',
  montana: 'Монтана',
  nebraska: 'Небраска',
  nevada: 'Невада',
  'new hampshire': 'Нью-Гэмпшир',
  'new jersey': 'Нью-Джерси',
  'new mexico': 'Нью-Мексико',
  'new york': 'Нью-Йорк',
  'north carolina': 'Северная Каролина',
  'north dakota': 'Северная Дакота',
  ohio: 'Огайо',
  oklahoma: 'Оклахома',
  oregon: 'Орегон',
  pennsylvania: 'Пенсильвания',
  'rhode island': 'Род-Айленд',
  'south carolina': 'Южная Каролина',
  'south dakota': 'Южная Дакота',
  tennessee: 'Теннесси',
  texas: 'Техас',
  utah: 'Юта',
  vermont: 'Вермонт',
  virginia: 'Виргиния',
  washington: 'Вашингтон',
  'west virginia': 'Западная Виргиния',
  wisconsin: 'Висконсин',
  wyoming: 'Вайоминг',
  'district of columbia': 'округ Колумбия',
  'puerto rico': 'Пуэрто-Рико',
  guam: 'Гуам',
  'virgin islands': 'Виргинские острова',
  'american samoa': 'Американское Самоа',
  'northern mariana islands': 'Северные Марианские острова',
  al: 'Алабама',
  ak: 'Аляска',
  az: 'Аризона',
  ar: 'Арканзас',
  ca: 'Калифорния',
  co: 'Колорадо',
  ct: 'Коннектикут',
  de: 'Делавэр',
  fl: 'Флорида',
  ga: 'Джорджия',
  hi: 'Гавайи',
  id: 'Айдахо',
  il: 'Иллинойс',
  in: 'Индиана',
  ia: 'Айова',
  ks: 'Канзас',
  ky: 'Кентукки',
  la: 'Луизиана',
  me: 'Мэн',
  md: 'Мэриленд',
  ma: 'Массачусетс',
  mi: 'Мичиган',
  mn: 'Миннесота',
  ms: 'Миссисипи',
  mo: 'Миссури',
  mt: 'Монтана',
  ne: 'Небраска',
  nv: 'Невада',
  nh: 'Нью-Гэмпшир',
  nj: 'Нью-Джерси',
  nm: 'Нью-Мексико',
  ny: 'Нью-Йорк',
  nc: 'Северная Каролина',
  nd: 'Северная Дакота',
  oh: 'Огайо',
  ok: 'Оклахома',
  or: 'Орегон',
  pa: 'Пенсильвания',
  ri: 'Род-Айленд',
  sc: 'Южная Каролина',
  sd: 'Южная Дакота',
  tn: 'Теннесси',
  tx: 'Техас',
  ut: 'Юта',
  vt: 'Вермонт',
  va: 'Виргиния',
  wa: 'Вашингтон',
  wv: 'Западная Виргиния',
  wi: 'Висконсин',
  wy: 'Вайоминг',
  dc: 'округ Колумбия',
  pr: 'Пуэрто-Рико',
  // Провинции и территории Канады.
  alberta: 'Альберта',
  'british columbia': 'Британская Колумбия',
  manitoba: 'Манитоба',
  'new brunswick': 'Нью-Брансуик',
  'newfoundland and labrador': 'Ньюфаундленд и Лабрадор',
  'nova scotia': 'Новая Шотландия',
  ontario: 'Онтарио',
  'prince edward island': 'Остров Принца Эдуарда',
  quebec: 'Квебек',
  saskatchewan: 'Саскачеван',
  yukon: 'Юкон',
  'northwest territories': 'Северо-Западные территории',
  nunavut: 'Нунавут',
  // Штаты Мексики, встречающиеся в данных USGS.
  'baja california': 'Нижняя Калифорния',
  'baja california sur': 'Южная Нижняя Калифорния',
  chiapas: 'Чьяпас',
  chihuahua: 'Чиуауа',
  colima: 'Колима',
  guerrero: 'Герреро',
  jalisco: 'Халиско',
  michoacan: 'Мичоакан',
  michoacán: 'Мичоакан',
  oaxaca: 'Оахака',
  sinaloa: 'Синалоа',
  sonora: 'Сонора',
  veracruz: 'Веракрус',
  // Частые регионы, моря и хребты в строках USGS.
  'balleny islands': 'Баллени',
  'banda sea': 'Море Банда',
  'celebes sea': 'Море Сулавеси',
  'bismarck sea': 'Море Бисмарка',
  'coral sea': 'Коралловое море',
  'philippine sea': 'Филиппинское море',
  'solomon sea': 'Соломоново море',
  'scotia sea': 'Море Ско́тия',
  'tasman sea': 'Тасманово море',
  'bonin islands': 'Бонинских островов',
  'izu islands': 'островов Идзу',
  'kermadec islands': 'Кермадек',
  'mariana islands': 'Марианских островов',
  "d'entrecasteaux islands": 'островов Д’Антркасто',
  'south sandwich islands': 'Южных Сандвичевых островов',
  'prince edward islands': 'островов Принца Эдуарда',
  'revilla gigedo islands': 'островов Ревилья-Хихедо',
  'aleutian islands': 'Алеутские острова',
  'fiji islands': 'Фиджи',
  'galapagos islands': 'Галапагосских островов',
  'macquarie island': 'острова Маккуори',
  'easter island': 'острова Пасхи',
  'mauritius - reunion': 'Маврикий — Реюньон',
  'mid-atlantic ridge': 'Срединно-Атлантический хребет',
  'east pacific rise': 'Восточно-Тихоокеанское поднятие',
  'indian ridge': 'Индийский хребет',
  'pacific-antarctic ridge': 'Тихоокеанско-Антарктический хребет',
  'west chile rise': 'Западно-Чилийское поднятие',
  'antarctic peninsula': 'Антарктический полуостров',
}

// ---------- Направления и стороны света ----------

/** Словарь названий для тестов: страны, регионы, акватории одним списком. */
export const PLACE_NAMES = PLACES

// ---------- Перекладка незнакомого названия ----------

/**
 * Правило перекладки латиницы в кириллицу для незнакомого названия: английское
 * и испано-португальское чтение. Правила идут от частного к общему, поэтому
 * каскадов нет — на выходе только кириллица: «Tosya → Тосья», «Nueva → Нуэва»,
 * «Station → Стейшн», «Lambasa → Ламбаса».
 */
const TRANSLIT_RULES: ReadonlyArray<[RegExp, string]> = [
  // В начале слова «e» перед согласной — «э» (Eltham → Элтам), прежде чем
  // соседние буквы уйдут в кириллицу; перед u слово разберёт правило «eu».
  [/^e(?=[a-st-z])/g, 'э'],
  // Буквы с диакритикой испанского и португальского; апостроф смягчает
  // («Kuril’sk → Курильск»).
  [/ñ/g, 'нь'],
  [/ã/g, 'ан'],
  [/õ/g, 'он'],
  [/ç/g, 'с'],
  [/á/g, 'а'],
  [/é/g, 'е'],
  [/í/g, 'и'],
  [/ó/g, 'о'],
  [/ú/g, 'у'],
  [/ü/g, 'у'],
  [/â/g, 'а'],
  [/ê/g, 'е'],
  [/î/g, 'и'],
  [/ô/g, 'о'],
  [/û/g, 'у'],
  [/[’‘']/g, 'ь'],
  // Сочетания ударной гласной с исходом: Station → Стейшн, Lake → Лейк.
  [/ation/g, 'ейшн'],
  [/tion/g, 'шн'],
  [/each(?![a-z])/g, 'ич'],
  [/ake(?![a-z])/g, 'ейк'],
  [/age(?![a-z])/g, 'идж'],
  [/eau/g, 'о'],
  [/eu/g, 'ю'],
  [/ew/g, 'ью'],
  // Основные диграфы.
  [/sch/g, 'ш'],
  [/tch/g, 'ч'],
  [/ch/g, 'ч'],
  [/sh/g, 'ш'],
  [/th/g, 'т'],
  [/ph/g, 'ф'],
  [/gh/g, 'г'],
  [/kh/g, 'х'],
  [/rh/g, 'р'],
  [/wh/g, 'у'],
  [/ck/g, 'к'],
  [/qu(?=[ei])/g, 'к'],
  [/qu/g, 'кв'],
  [/gue/g, 'г'],
  [/gui/g, 'г'],
  [/kj/g, 'кь'],
  [/ng/g, 'нг'],
  [/nk/g, 'нк'],
  [/mb(?![a-z])/g, 'м'],
  // Испано-итальянское «ll»: перед a/o/u — «лья» (Villa → Вилья), перед e/i —
  // «ль», на конце и в остальных случаях — «лл» (Hill → Хилл).
  [/ll([aou])/g, 'лья'],
  [/ll(?=[ei])/g, 'ль'],
  [/ll/g, 'лл'],
  [/rr/g, 'рр'],
  [/ss/g, 'сс'],
  [/tt/g, 'тт'],
  [/mm/g, 'мм'],
  [/nn/g, 'нн'],
  [/pp/g, 'пп'],
  [/bb/g, 'бб'],
  [/dd/g, 'дд'],
  [/gg(?![a-z])/g, 'гг'],
  [/ff/g, 'фф'],
  [/zz/g, 'цц'],
  // Сдвоенные и сочетанные гласные: Cooper → Купер, Caluula → Калуула,
  // Aisen → Айсен.
  [/aa/g, 'а'],
  [/ai/g, 'ай'],
  [/ee/g, 'и'],
  [/oo/g, 'у'],
  [/ii/g, 'и'],
  [/uu/g, 'уу'],
  // Испанская «ue»: Nueva → Нуэва, Buenos → Буэнос.
  [/ue/g, 'уэ'],
  // y: после гласной — «й» (Mayan → Майан); в начале перед гласной —
  // «я/ю/йо/йе/йи» (Yakutat → Якутат); после согласной перед гласной —
  // смягчение (Tosya → Тосья, Kenya → Кенья); иначе — «и» (Sydney → Сидней).
  [/([aeiou])y/g, '$1й'],
  [/^ya/g, 'я'],
  [/^yu/g, 'ю'],
  [/^yo/g, 'йо'],
  [/^ye/g, 'йе'],
  [/^yi/g, 'йи'],
  [/ya/g, 'ья'],
  [/yu/g, 'ю'],
  [/yo/g, 'ьо'],
  [/ye/g, 'ье'],
  [/yi/g, 'ьи'],
  [/y(?![a-z])/g, 'и'],
  [/y/g, 'и'],
  // Согласные, читающиеся по соседней гласной: c перед e/i/y — «с», иначе «к»;
  // g перед e/i — «дж» (George → Джордж), иначе «г»; x в начале — «с»
  // (Xizang → Сизанг).
  [/c(?=[eiy])/g, 'с'],
  [/c/g, 'к'],
  [/g(?=[ei])/g, 'дж'],
  [/g/g, 'г'],
  [/(?<![a-z])x/g, 'с'],
  [/x/g, 'кс'],
  // w между гласными — «в» (Luwuk → Лувук), в остальных случаях — «у»
  // (Watson → Уатсон, Willow → Уиллоу).
  [/([aeiou])w(?=[aeiou])/g, '$1в'],
  [/w/g, 'у'],
  // Одиночные согласные и гласные; в начале слова «e» — «э» (Eltham → Элтам).
  [/b/g, 'б'],
  [/d/g, 'д'],
  [/f/g, 'ф'],
  [/h/g, 'х'],
  [/j/g, 'дж'],
  [/k/g, 'к'],
  [/l/g, 'л'],
  [/m/g, 'м'],
  [/n/g, 'н'],
  [/p/g, 'п'],
  [/q/g, 'к'],
  [/r/g, 'р'],
  [/s/g, 'с'],
  [/t/g, 'т'],
  [/v/g, 'в'],
  [/z/g, 'з'],
  [/a/g, 'а'],
  [/e/g, 'е'],
  [/i/g, 'и'],
  [/o/g, 'о'],
  [/u/g, 'у'],
]

/**
 * Служебные слова остаются строчными внутри названия («Сан-Матео-дель-Мар»),
 * артикль «the» опускается. Слово, где чтение расходится с правилом, —
 * отдельная строка перекладки.
 */
const LOWER_WORDS: ReadonlySet<string> = new Set([
  'de',
  'del',
  'la',
  'las',
  'los',
  'das',
  'dos',
  'do',
  'da',
  'of',
  'and',
  'y',
  'e',
  'i',
])

const WORD_RULES: Readonly<Record<string, string>> = {
  del: 'дель',
}

const DROP_WORDS: ReadonlySet<string> = new Set(['the'])

/**
 * Родовое слово в конце незнакомого названия: по-русски оно стоит впереди —
 * «Kuril Islands → острова Курил», «Carlsberg Ridge → хребет Карлсберг».
 */
const GENERIC_WORDS: Readonly<Record<string, string>> = {
  island: 'остров',
  islands: 'острова',
  isle: 'остров',
  isles: 'острова',
  sea: 'море',
  seas: 'моря',
  ridge: 'хребет',
  ridges: 'хребты',
  rise: 'поднятие',
  rises: 'поднятия',
  ocean: 'океан',
  oceans: 'океаны',
  archipelago: 'архипелаг',
  plateau: 'плато',
  peninsula: 'полуостров',
  peninsulas: 'полуострова',
  basin: 'котловина',
  basins: 'котловины',
  trench: 'желоб',
  trenches: 'желоба',
  gulf: 'залив',
  gulfs: 'заливы',
  cape: 'мыс',
  capes: 'мысы',
  strait: 'пролив',
  straits: 'проливы',
  bank: 'банка',
  banks: 'банки',
  volcano: 'вулкан',
  volcanoes: 'вулканы',
}

const HAS_LATIN = /[a-z]/i
const HAS_DIGIT = /\d/

/** Название начинается с родового слова («остров …», «хребет …»). */
const GENERIC_LEAD =
  /^(острова?|мор[яе]|хребе[тт]ы?|поднятия?|океаны?|архипелаг|плато|полуострова?|котловины?|желоб[а]?|заливы?|мысы?|проливы?|банки?|вулканы?)\s/u

/** Перекладка одного слова: латиница → кириллица; служебное — по своей строке. */
const TRANSLIT_CACHE = new Map<string, string>()

function translitWord(word: string): string {
  const lower = word.toLowerCase()
  const override = WORD_RULES[lower]
  if (override != null) {
    return override
  }
  const cached = TRANSLIT_CACHE.get(lower)
  if (cached != null) {
    return cached
  }
  let text = lower
  for (const [pattern, replacement] of TRANSLIT_RULES) {
    text = text.replace(pattern, replacement)
  }
  TRANSLIT_CACHE.set(lower, text)
  return text
}

/** Первая буква слова в верхний регистр: «курил» → «Курил». */
function capitalizeWord(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`
}

/**
 * Перекладка названия целиком: слова через дефис («Attu Station →
 * Атту-Стейшн»); служебные слова остаются строчными («…дель-Мар»).
 */
function translitName(segment: string): string | null {
  const words = segment
    .trim()
    .split(/\s+|\s*-\s*/)
    .filter((word) => word.length > 0)
  const parts: string[] = []
  for (const word of words) {
    const lower = word.toLowerCase()
    // Слово с цифрой — адрес, не название; кириллица не перекладывается.
    if (HAS_DIGIT.test(word) || !HAS_LATIN.test(word)) {
      parts.push(lower)
      continue
    }
    if (DROP_WORDS.has(lower)) {
      continue
    }
    const ru = translitWord(word)
    if (ru.length === 0) {
      continue
    }
    parts.push(LOWER_WORDS.has(lower) || WORD_RULES[lower] != null ? ru : capitalizeWord(ru))
  }
  const joined = parts.filter((part) => part.length > 0).join('-')
  return joined.length === 0 ? null : joined
}

/** Перекладка одного отрезка до запятой; незнакомого — в кириллицу. */
function translitSegment(segment: string): string | null {
  const trimmed = segment.trim()
  // Кириллица и цифры перекладке не подлежат — только латиница.
  if (trimmed.length === 0 || !HAS_LATIN.test(trimmed)) {
    return null
  }
  const lead = /^(.+?)\s+([a-z]+)$/i.exec(trimmed)
  const generic = lead == null ? null : GENERIC_WORDS[lead[2]!.toLowerCase()]
  if (lead != null && generic != null) {
    const rest = translitName(lead[1]!)
    return rest == null ? null : `${generic} ${rest}`
  }
  return translitName(trimmed)
}

/** Румб USGS → название направления в дательном падеже: «к <значение> от …». */
const DIRECTIONS: Readonly<Record<string, string>> = {
  N: 'северу',
  NNE: 'северу-северо-востоку',
  NE: 'северо-востоку',
  ENE: 'востоку-северо-востоку',
  E: 'востоку',
  ESE: 'востоку-юго-востоку',
  SE: 'юго-востоку',
  SSE: 'югу-юго-востоку',
  S: 'югу',
  SSW: 'югу-юго-западу',
  SW: 'юго-западу',
  WSW: 'западу-юго-западу',
  W: 'западу',
  WNW: 'западу-северо-западу',
  NW: 'северо-западу',
  NNW: 'северу-северо-западу',
}

/** Сторона света в обороте «south of …» — тот же дательный падеж. */
const SIDE_WORDS: Readonly<Record<string, string>> = {
  north: DIRECTIONS.N!,
  northeast: DIRECTIONS.NE!,
  east: DIRECTIONS.E!,
  southeast: DIRECTIONS.SE!,
  south: DIRECTIONS.S!,
  southwest: DIRECTIONS.SW!,
  west: DIRECTIONS.W!,
  northwest: DIRECTIONS.NW!,
}

/** Прилагательное перед регионом («Central California») в мужском роде. */
const ADJECTIVES: Readonly<Record<string, string>> = {
  north: 'северный',
  northern: 'северный',
  northeast: 'северо-восточный',
  northeastern: 'северо-восточный',
  east: 'восточный',
  eastern: 'восточный',
  southeast: 'юго-восточный',
  southeastern: 'юго-восточный',
  south: 'южный',
  southern: 'южный',
  southwest: 'юго-западный',
  southwestern: 'юго-западный',
  west: 'западный',
  western: 'западный',
  northwest: 'северо-западный',
  northwestern: 'северо-западный',
  central: 'центральный',
}

/** Кириллица в слове запроса — сигнал к совпадению по началу слова. */
const CYRILLIC = /[а-яё]/u

// ---------- Перевод фразы ----------

/** Первая буква в верхний регистр: «южная аляска» → «Южная Аляска». */
function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * Род прилагательного по русскому названию: слова на «-а/-я» — женский,
 * на «-о/-е» — средний, остальные — мужской («Центральная Калифорния»,
 * «Центральное Айдахо», «Центральный Срединно-Атлантический хребет»).
 */
function agreeAdjective(base: string, noun: string): string {
  const stem = base.slice(0, -2)
  if (/[ая]$/u.test(noun)) {
    return `${stem}ая`
  }
  if (/[ое]$/u.test(noun)) {
    return `${stem}ое`
  }
  return base
}

/**
 * Перевод через запятую: каждый отрезок ищется в словаре; незнакомое название
 * до запятой перекладывается латиницей в кириллицу, страна и регион после
 * запятой остаются словарными. Ни один отрезок не тронулся — null.
 */
function translatePhrase(text: string): string | null {
  let changed = false
  const segments = text.split(/\s*,\s*/).map((segment, index) => {
    const ru = PLACES[segment.toLowerCase()]
    if (ru != null) {
      changed = true
      return ru
    }
    if (index === 0) {
      const translit = translitSegment(segment)
      if (translit != null && translit !== segment) {
        changed = true
        return translit
      }
    }
    return segment
  })
  return changed ? segments.join(', ') : null
}

/** Хвост оборота: переводим, что узнали; незнакомое остаётся как в источнике. */
function translateKnown(text: string): string {
  return translatePhrase(text) ?? text
}

/** Русское название одной фразы USGS; незнакомая фраза — как есть. */
function translatePlace(text: string): string {
  // «N km DIR of Место, Страна» — доминирующий шаблон USGS.
  const distance = /^(\d+)\s+km\s+([a-zA-Z]{1,3})\s+of\s+(.+)$/u.exec(text)
  if (distance) {
    const direction = DIRECTIONS[distance[2]!.toUpperCase()]
    if (direction != null) {
      // Хвост «Место, Страна»: страна ставится первой — «Филиппины, 84 км
      // к востоку от Барселона». Порядок источника читается как утверждение
      // про испанскую Барселону, а город с таким именем есть на Филиппинах:
      // глаз должен цепляться за страну. Страна узнаётся словарём; незнакомый
      // хвост (…, Om Oblast) остаётся в порядке источника.
      const tail = distance[3]!
      const comma = tail.lastIndexOf(',')
      if (comma > 0) {
        const head = tail.slice(0, comma).trim()
        const country = tail.slice(comma + 1).trim()
        const countryRu = PLACES[country.toLowerCase()]
        if (countryRu != null && head.length > 0) {
          return `${capitalize(countryRu)}, ${distance[1]} км к ${direction} от ${translateKnown(head)}`
        }
      }
      return `${distance[1]} км к ${direction} от ${translateKnown(tail)}`
    }
  }
  // «X region» — «район X»; если при перекладке родовое слово уже встало
  // впереди («остров Ассенсион»), второе «район» не нужно.
  const region = /^(.+)\s+region$/iu.exec(text)
  if (region) {
    const known = translateKnown(region[1]!)
    return GENERIC_LEAD.test(known) ? capitalize(known) : `район ${known}`
  }
  // «off the coast of X» и «off the west coast of X».
  const coast =
    /^off\s+the\s+(?:(north|northeast|east|southeast|south|southwest|west|northwest)\s+)?coast\s+of\s+(.+)$/iu.exec(
      text,
    )
  if (coast) {
    // Сторона в списке — прилагательное точно есть в словаре.
    const side = coast[1] == null ? '' : `${agreeGenitive(ADJECTIVES[coast[1]]!)} `
    return `у ${side}побережья ${translateKnown(coast[2]!)}`
  }
  // «south of the Fiji Islands» — сторона света перед известным местом.
  const sideOf =
    /^(north|northeast|east|southeast|south|southwest|west|northwest)\s+of\s+(?:the\s+)?(.+)$/iu.exec(
      text,
    )
  if (sideOf) {
    const direction = SIDE_WORDS[sideOf[1]!.toLowerCase()]
    if (direction != null) {
      return `к ${direction} от ${translateKnown(sideOf[2]!)}`
    }
  }
  // Целиком известное название («Banda Sea»).
  const whole = PLACES[text.toLowerCase()]
  if (whole != null) {
    return whole
  }
  // Прилагательное перед известным регионом: «Central California». Если при
  // перекладке родовое слово встало впереди («острова Саут-Шетланд»),
  // согласование «южный острова» ломается — фраза перекладывается целиком.
  const adjective = /^([a-zA-Z]+)\s+(.+)$/u.exec(text)
  if (adjective != null) {
    const masculine = ADJECTIVES[adjective[1]!.toLowerCase()]
    if (masculine != null) {
      const rest = translatePhrase(adjective[2]!)
      if (rest != null && !GENERIC_LEAD.test(rest)) {
        return capitalize(`${agreeAdjective(masculine, rest)} ${rest}`)
      }
    }
  }
  return translatePhrase(text) ?? text
}

/** Родительный падеж прилагательного: «западного побережья». */
function agreeGenitive(base: string): string {
  return `${base.slice(0, -2)}ого`
}

/**
 * Русское название места по строке USGS: «295 km ESE of Attu Station, Alaska»
 * → «295 км к востоку-юго-востоку от Атту-Стейшн, Аляска». null и пустая
 * строка возвращаются как есть; незнакомое название перекладывается
 * в кириллицу, неузнанные отрезки остаются как в источнике.
 *
 * Результаты запоминаются: поиск по месту за всю историю живой ленты читает
 * placeLabel на каждой строке, и перекладка не должна считаться дважды.
 */
const LABEL_CACHE = new Map<string, string | null>()

export function placeLabel(place: string | null): string | null {
  if (place == null) {
    return null
  }
  const cached = LABEL_CACHE.get(place)
  if (cached !== undefined) {
    return cached
  }
  const text = place.trim()
  const label = text.length === 0 ? place : translatePlace(text)
  LABEL_CACHE.set(place, label)
  return label
}

// ---------- Поиск по месту ----------

/** Вхождение с начала слова: «япон» в «Пьяпон» не засчитывается. */
function includesWordPrefix(haystack: string, needle: string): boolean {
  let from = 0
  while (from <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, from)
    if (index < 0) {
      return false
    }
    if (index === 0 || !/[а-яё]/u.test(haystack[index - 1] ?? '')) {
      return true
    }
    from = index + 1
  }
  return false
}

/** Слово совпало с названием: целиком или по началу (русские окончания). */
function wordMatches(word: string, haystack: string): boolean {
  if (!CYRILLIC.test(word)) {
    return haystack.includes(word)
  }
  if (includesWordPrefix(haystack, word)) {
    return true
  }
  if (word.length < 5) {
    return false
  }
  // «японии» → «япон»: окончание отбрасываем, начало слова сравниваем.
  const stem = word.slice(0, Math.max(word.length - 2, 4))
  return includesWordPrefix(haystack, stem)
}

/** Нижний регистр с запоминанием: поиск по месту читает одни и те же строки. */
const LOWER_CACHE = new Map<string, string>()

function lowerCached(value: string): string {
  let lowered = LOWER_CACHE.get(value)
  if (lowered === undefined) {
    lowered = value.toLowerCase()
    LOWER_CACHE.set(value, lowered)
  }
  return lowered
}

/** Разобранные слова запроса: один и тот же терм приходит на каждую строку. */
const SEARCH_WORDS = new Map<string, string[]>()

/**
 * Поиск по месту: каждое слово запроса (от двух букв, без учёта регистра)
 * должно найтись в исходной строке или в русском названии. Русские слова
 * длиной от пяти букв совпадают по началу слова, поэтому «в Японии» находит
 * «Япония». Пустой запрос совпадает со всем.
 */
export function matchesQuakeSearch(
  term: string,
  place: string | null,
  label: string | null,
): boolean {
  let words = SEARCH_WORDS.get(term)
  if (words == null) {
    words = term
      .toLowerCase()
      .split(/\s+/u)
      .filter((word) => word.length >= 2)
    SEARCH_WORDS.set(term, words)
  }
  if (words.length === 0) {
    return true
  }
  const haystacks = [place, label]
    .filter((value): value is string => value != null && value.length > 0)
    .map(lowerCached)
  if (haystacks.length === 0) {
    return false
  }
  return words.every((word) => haystacks.some((haystack) => wordMatches(word, haystack)))
}
