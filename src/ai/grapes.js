// Для состава и прямых упоминаний в заметках используем одни и те же названия.
// Варианты Pinot Noir — plantgrape.fr/fr/varietes/varietes-a-fruits/218
const varieties = [
  ['Пино Нуар','Пино Неро','Pinot Nero','Pinot Noir'], ['Пино Менье','Pinot Meunier'],
  ['Санджовезе','Санджовезэ','Sangiovese'], ['Мерло','Merlot'], ['Шардоне','Chardonnay'],
  ['Каберне Совиньон','Cabernet Sauvignon'], ['Каберне Фран','Cabernet Franc'],
  ['Совиньон Блан','Sauvignon Blanc'], ['Саперави','Saperavi'], ['Рислинг','Riesling'],
  ['Шенен Блан','Chenin Blanc'], ['Пино Гриджо','Pinot Grigio'], ['Пино Гри','Pinot Gris'],
  ['Мальбек','Malbec'], ['Сира','Syrah'], ['Шираз','Shiraz'], ['Гаме','Gamay'],
  ['Темпранильо','Tempranillo'], ['Гренаш','Grenache'], ['Неббиоло','Nebbiolo'],
  ['Пино Блан','Pinot Blanc'], ['Вионье','Viognier'], ['Барбера','Barbera'],
  ['Гевюрцтраминер','Gewürztraminer'], ['Альбариньо','Albariño'], ['Верментино','Vermentino'],
  ['Мускат','Muscat'], ['Карменер','Carmenère'], ['Зинфандель','Zinfandel'],
  ['Мурведр','Mourvèdre'], ['Гарнача','Garnacha'], ['Пти Вердо','Petit Verdot'],
  ['Сибирьковый'], ['Красностоп Золотовский'], ['Цимлянский чёрный'], ['Кокур'],
];

const key = s => s.trim().toLowerCase().replace(/ё/g,'е').replace(/[-\s]+/g,' ');
const names = new Map(varieties.flatMap(group => group.map(s => [key(s),group[0]])));
export const knownGrape = name => names.get(key(name));

// Явное признание автора отделяем от оценки конкретного вина.
// Узкий набор простых конструкций страхует пропуски при разборе нескольких реакций.
export function declarations(text) {
  const found = [];
  const re = /(?:^|[.,;!?]\s*|(?:^|\s)(?:но|хотя|вообще)\s+)(?:я\s+|мне\s+)?(?:очень\s+)?(не люблю|не нравится|люблю|обожаю|нравится)\s+(?:сорт\s+)?([\p{L}-]+(?:\s+[\p{L}-]+){0,2})(?=\s*(?:$|[.,;!]))/giu;
  for (const match of text.matchAll(re)) {
    const grape = knownGrape(match[2]);
    if (grape) found.push({grape:match[2], reaction:/^не /i.test(match[1]) ? 'dislike' : 'like',
      quote:match[0].replace(/^[.,;!?]\s*/,'').trim()});
  }
  return found;
}
