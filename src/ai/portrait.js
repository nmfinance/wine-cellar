import { acceptedScore, styleOf, tastedWines } from './profileCore.js';

// Сначала среднее внутри бутылки, затем между разными винами.
const scales = [
  ['acidity','Кислотность','низкая','высокая'],
  ['tannins','Танины','мягкие','жёсткие'],
  ['body','Тело','лёгкое','полное'],
  ['sweetness','Сладость','сухое','сладкое'],
  ['aromaIntensity','Интенсивность аромата','тонкий','яркий'],
];
const mean = values => values.reduce((a,b) => a+b,0)/values.length;

// С P12 до P24.1 полная анкета сохраняла все пять шкал со стартом на 70.
// Это только подпись и данные графика. Не дописываем changedFields в базу
// и не подменяем явные наблюдения для сопоставления вин и советов ИИ.
const legacyDefault = 70;
const valid = n => Number.isFinite(n) && n >= 0 && n <= 100;
export const oldForm = t => !Object.hasOwn(t,'changedFields') && t.scores && valid(t.finishLength) &&
  valid(t.aromaIntensity) && ['acidity','tannins','body','sweetness','balance'].every(k=>valid(t.taste?.[k]));

export function sensoryChart(tastings,wines,minScore=8,style='',notes) {
  const rows = tastedWines(tastings,wines).filter(r => r.score != null && r.score >= minScore &&
    (!style || style === r.style));
  const ids = new Set(rows.map(r => r.wine.id));
  const records = tastings.filter(t=>ids.has(t.wineId));
  const legacy = new Set(records.filter(oldForm));
  let recovered = 0;
  const axes = scales.map(([key,title,low,high]) => {
    const values = new Map();
    for (const t of records) {
      const v = key === 'aromaIntensity' ? t[key] : t.taste?.[key];
      if (!valid(v)) continue;
      if (legacy.has(t)) {
        if (v === legacyDefault && !t.scaleReviews?.[key]?.confirmed) continue;
        recovered++;
      } else if (!Array.isArray(t.changedFields) || !t.changedFields.includes(key)) continue;
      if (!values.has(t.wineId)) values.set(t.wineId,[]);
      values.get(t.wineId).push(v);
    }
    const n = values.size;
    return {key,title,low,high,n,value:n ? Math.round(mean([...values.values()].map(mean))) : null};
  });
  const counts = new Map();
  for (const row of rows) for (const name of row.aromas) counts.set(name,(counts.get(name) || 0)+1);
  const aromas = [...counts].sort(([a,n],[b,m])=>m-n || a.localeCompare(b,'ru')).slice(0,5);
  // Отдельно считаем частоту реакций, независимо от интенсивности.
  const reactions = [];
  for (const g of notes?.all || []) {
    if (g.answer || g.grape) continue;
    const samples = g.examples.filter(x=>ids.has(x.wineId));
    const total = new Set(samples.map(x=>x.wineId)).size;
    if (total < 2 || new Set(samples.map(x=>x.reaction)).size > 1) continue;
    reactions.push({key:g.key,label:traitName(g),total,positive:samples[0].reaction==='like'});
  }
  reactions.sort((a,b)=>b.total-a.total);
  return {axes,aromas,n:ids.size,nose:rows.filter(r=>r.aromas.length).length,reactions:reactions.slice(0,4),
    recovered,legacyTotal:legacy.size*scales.length};
}

export const traitName = g => g.grape || (g.trait === 'drinkability' ? 'Питкость' : g.label);
export const reactionOf = g => g.answer || (g.mixed ? 'mixed' : g.like ? 'like' : 'dislike');

export function leadingGroups(notes) {
  const groups = notes?.all || [];
  const positive = groups.filter(g => reactionOf(g) === 'like' && (g.answer || g.n >= 2 || g.grape));
  const best = positive.filter(g => !g.grape && g.n >= 2);
  const main = (best.length ? best : positive).slice(0,2);
  const rest = groups.filter(g=> !main.includes(g)).sort((a,b) =>
    Number(!!b.answer) - Number(!!a.answer) || Number(!!b.grape) - Number(!!a.grape) || b.n-a.n);
  return {main,rest};
}

const yearMonth = d => {
  const date = new Date(d || '');
  if (!Number.isFinite(+date)) return null;
  if (d.length === 10) return d.slice(0,7);
  return date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0');
};
const byDate = (a,b) => String(a.date).localeCompare(String(b.date)) || String(a.tastingId).localeCompare(String(b.tastingId));

// Два независимых месяца одного стиля. Ни одна бутылка не голосует с обеих сторон.
// Противоречие внутри месяца не объявляем переменой вкуса.
function shifts(group,points,emit) {
  const styles = new Map();
  for (const x of points) {
    if (!styles.has(x.style)) styles.set(x.style,new Map());
    const months = styles.get(x.style);
    if (!months.has(x.month)) months.set(x.month,[]);
    months.get(x.month).push(x);
  }
  for (const [style,months] of styles) {
    let last;
    for (const samples of months.values()) {
      const current = new Map(samples.map(x=>[x.wineId,x]));
      const signal = samples.every(x=>x.reaction === samples[0].reaction) && current.size >= 3;
      if (signal && last && last[0].reaction !== samples[0].reaction) {
        const earlier = last.filter(x=>!current.has(x.wineId));
        if (earlier.length >= 3) {
          const title = traitName(group) + ' · возможная перемена';
          const trend = samples[0].reaction === 'like' ? 'раньше мешало, теперь нравится' : 'раньше нравилось, теперь мешает';
          emit(samples.at(-1),{kind:'shift',group:group.key,title,body:style + ' — ' + trend +
            '. Сравни впечатления за два месяца. Возможно, дело в самих винах.',examples:[...earlier,...current.values()]});
        }
      }
      last = signal ? [...current.values()] : null;
    }
  }
}

export function portraitHistory(tastings,wines,notes,feedback={}) {
  const catalog = new Map(wines.map(w=>[w.id,w]));
  const source = new Map(tastings.map(t=>[t.id,t]));
  const months = new Map();
  function bucket(month) {
    if (!months.has(month)) months.set(month,{month,count:0,events:[],entries:[]});
    return months.get(month);
  }
  function emit(x,event) {
    const t = source.get(x.tastingId);
    const snapshot = t?.tasteAnalysis?.snapshot;
    const atAnalysis = Array.isArray(snapshot) && snapshot.find(s=>s.key===event.group);
    bucket(x.month).events.push({...event,date:x.date,tastingId:x.tastingId,atAnalysis,
      recordedAt:t?.tasteAnalysis?.recordedAt, key:event.kind+'|'+(event.group || event.title)+'|'+x.tastingId});
  }
  const styles = new Set();
  for (const t of [...tastings].sort(byDate)) {
    const w = catalog.get(t.wineId);
    const month = yearMonth(t.date);
    if (!w || !month) continue;
    const style = styleOf(w);
    const x = {date:t.date,month,tastingId:t.id,name:w.name,style,score:acceptedScore(t) ? t.totalScore : null};
    bucket(month).entries.push(x);
    if (!styles.has(style)) {
      styles.add(style);
      emit(x,{kind:'new',title:style,body:'Первая дегустация этого стиля в дневнике.',examples:[x]});
    }
  }
  for (const group of notes?.all || []) {
    const samples = group.examples.map(x=>({...x,month:yearMonth(x.date)})).filter(x=>x.month).sort(byDate);
    const first = new Map();
    const seenStyles = new Set();
    const reactions = new Set();
    for (const x of samples) {
      const fresh = !first.has(x.wineId);
      const newStyle = !seenStyles.has(x.style);
      seenStyles.add(x.style);
      const conflict = reactions.size === 1 && !reactions.has(x.reaction);
      reactions.add(x.reaction);
      if (fresh) first.set(x.wineId,x);
      const n = first.size;
      if (conflict) {
        emit(x,{kind:'mixed',group:group.key,title:traitName(group),body:'Появились разные реакции. Теперь я осторожнее с этим выводом.',
          examples:[first.values().next().value,x]});
      } else if (fresh && n>3 && newStyle && !group.grape && reactions.size===1) {
        emit(x,{kind:'broader',group:group.key,title:traitName(group),
          body:'Теперь и в категории «'+x.style+'». '+(x.reaction==='like' ? 'Это снова понравилось.' : 'Это снова помешало.'),
          examples:[first.values().next().value,x]});
      } else if (fresh && n <= 3 && reactions.size === 1) {
        const scope = new Set([...first.values()].map(p=>p.style)).size > 1 ? 'в разных стилях' : x.style.toLowerCase();
        const label = x.reaction === 'like' ? 'Понравилось' : 'Не понравилось';
        emit(x,{kind:['','first','repeat','steady'][n],group:group.key,title:traitName(group),
          body:label + ' · ' + (group.grape ? 'прямое мнение о сорте' : scope) + '. ' +
            ['','Первый пример в твоих записях.','Ты отметил это уже у двух разных вин.',
              'Три разных вина подтверждают вывод.'][n],examples:[...first.values()]});
      }
    }
    shifts(group,samples,emit);
    for (const edit of feedback?.[group.key]?.history || []) {
      const month = yearMonth(edit.date);
      if (!month) continue;
      const wording = {like:'Нравится',dislike:'Не нравится',skip:'Исключить из советов',reset:'Вернуться к автоматическому выводу'};
      bucket(month).events.push({kind:'edit',key:group.key+'|'+edit.date,date:edit.date,title:traitName(group),
        body:wording[edit.answer],examples:[]});
    }
  }
  const priority = ['edit','shift','steady','broader','mixed','repeat','new','first'];
  let count = 0;
  return [...months.values()].sort((a,b)=>a.month.localeCompare(b.month)).map(m=>{
    count += m.entries.length;
    return {...m,count,events:m.events.sort((a,b)=>priority.indexOf(a.kind)-priority.indexOf(b.kind) || byDate(b,a))};
  });
}

export const milestones = {
  first:'Предположение', repeat:'Наблюдение', steady:'Устойчивое предпочтение',
  new:'Открытие', broader:'В новом стиле', mixed:'Разные впечатления', shift:'Возможная перемена', edit:'Твоё уточнение',
};
