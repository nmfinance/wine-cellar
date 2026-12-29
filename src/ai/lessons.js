// Задания собираются на устройстве из того же профиля. Никаких фоновых запросов.
import { reactionOf, traitName } from './portrait.js';
import { styleOf } from './profileCore.js';

const shared = [
  {id:'balance', title:'Что держит вино в равновесии?', traits:['balance','imbalance','drinkability'],
    question:'После первого глотка отметь, что выступает сильнее всего. Снова попробуй через несколько минут. Что стало гармоничнее, а что мешает?'},
  {id:'food', title:'До и после еды', traits:['food_pairing','sweet_grip'],
    question:'Попробуй вино отдельно, а затем после кусочка блюда. Что изменилось в кислотности и сладости? Как тебе больше нравится?'},
  {id:'air', title:'Как меняется аромат',traits:['development','aeration','intense_nose','muted_nose','zest'],
    question:'Выбери один аромат и вернись к бокалу через десять минут. Он стал ярче или уступил место другому? В какой момент тебе понравилось больше?'},
  {id:'warmth', title:'Тепло в послевкусии', traits:['alcohol','long_finish','short_finish'],
    question:'Проследи, что останется после глотка. Когда исчезнет вкус фруктов, чувствуется ли тепло алкоголя? Насколько оно уместно?'},
  {id:'fresh', title:'Свежесть или терпкость?', traits:['grip_freshness','soft_tannin','firm_tannin','high_acid'],
    question:'Сначала обрати внимание, стягивает ли дёсны, затем на ощущение свежести. Как тебе это сочетание?'},
  {id:'sweet', title:'Сладость в носу и на языке',traits:['sweet_nose','sweet_palate','dry_palate','honey'],
    question:'По аромату предположи, насколько сладким будет вино. Сравни с первым глотком. Нравится ли тебе такое сочетание?'},
];

export function lessonChoices(data,tastings) {
  const groups = data.notes?.all || [];
  const completed = new Map();
  for (const t of tastings) for (const q of t.aiQuestions || []) {
    if (q?.lesson && q.answer?.trim()) completed.set(q.lesson,Math.max(completed.get(q.lesson) || 0,Date.parse(t.createdAt || t.date) || 1));
  }
  const styles = data.styles.filter(s=>s.rated).sort((a,b)=>b.avg-a.avg);
  const favorite = styles.find(s=>s.rated>=2) || styles[0];
  const options = shared.map(task=>{
    const trigger = groups.find(g=>task.traits.includes(g.trait) && reactionOf(g) !== 'skip');
    const style = favorite?.style;
    const why = trigger ? 'В твоих записях встречается «' + traitName(trigger).toLowerCase() +
      '». Предлагаю присмотреться к этому ощущению.' : style
      ? 'Попробуй на знакомом стиле «' + style + '» или на любом другом вине.'
      : 'Подойдёт для следующей дегустации любого вина.';
    return {...task,why,weight:trigger ? trigger.n + (trigger.answer ? 5 : 1) : 0};
  });
  const orange = styles.find(s=>s.style.startsWith('Оранжевые') && s.rated >= 2 && s.avg >= 8);
  if (orange && !groups.some(g=>g.trait==='grip_freshness' && reactionOf(g)==='skip')) {
    options.push({id:'orange',title:'Текстура оранжевого вина',style:orange.style,weight:20,
      why:'У твоих оранжевых высокая средняя оценка. Попробуем понять, что тебе в них нравится.',
      question:'Что тебе интереснее в этом оранжевом вине — аромат, лёгкая терпкость или свежесть после глотка? Как они сочетаются?'});
  }
  if (favorite?.examples.length >= 2) {
    const ref = favorite.examples[0];
    options.push({id:'compare',title:'Два вина одного стиля',style:favorite.style,weight:2,
      why:'Для сравнения возьмём одно из твоих самых высоко оценённых вин этого стиля.',
      reference:ref.id,question:'Вспомни предыдущее вино этого стиля. Какое из двух кажется более насыщенным? Какое хочется попробовать снова и почему?'});
  }
  return options.sort((a,b)=>(completed.get(a.id)||0)-(completed.get(b.id)||0) || b.weight-a.weight);
}

export function matchesLesson(lesson,wine) {
  return !!lesson && !!wine && (!lesson.style || lesson.style === styleOf(wine)) && lesson.reference !== wine.id;
}
