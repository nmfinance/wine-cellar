import { db } from '../db.js';
import { countryCode, regionKey } from '../api/geocode.js';
import { normalizeName, transliterate } from './normalize.js';
import { trusted } from './mapWines.js';
import { eligible } from './geoLabels.js';

const key = s => normalizeName(s) || String(s ?? '').trim().toLowerCase();
const country = s => countryCode(s) || key(s);
const distinct = list => [...new Set(list.filter(Boolean))];
export const passportId = w => w.passportId || w.id;
export const aliases = w => trusted(w) && Array.isArray(w.geoSource?.aliases) ? w.geoSource.aliases : [];

function candidates(wine, all) {
  const name = key(wine.wineryName);
  const local = all.filter(w => country(w.country) === country(wine.country));
  const exact = local.filter(w => key(w.name) === name);
  if (exact.length || !country(wine.country) || name.length < 4) return exact;
  const matches = local.filter(w => trusted(w) && (aliases(w).some(s => key(s) === name) ||
    (wine.region && regionKey(wine.region) === regionKey(w.region) &&
      transliterate(key(w.name)) === transliterate(name))));
  const roots = new Set(matches.map(passportId));
  return local.filter(w => roots.has(passportId(w)));
}

// Разные адреса производства одного хозяйства имеют отдельные координаты.
// Паспорт принадлежит первой записи. Адрес розлива и бренд не служат ключами.
function chooseSite(wine, sites, existing) {
  const address = key(wine.productionAddress);
  const roots = distinct(sites.map(passportId));
  const matching = address ? sites.filter(w => key(w.siteAddress) === address) : [];
  if (matching.length === 1) return { site: matching[0] };
  if (roots.length > 1 || matching.length > 1) return { ambiguous: true };
  if (sites.length === 1 && (!address || !sites[0].siteAddress)) {
    const site = sites[0];
    if (!existing && wine.region && site.region && regionKey(wine.region) !== regionKey(site.region)) {
      return address ? { parent: site } : { ambiguous: true };
    }
    return { site };
  }
  if (sites.length && !address) return { ambiguous: true };
  return { parent: sites.find(w => w.id === roots[0]) };
}

export async function linkSite(id) {
  return db.transaction('rw', db.wines, db.wineries, db.tastings, async () => {
    const wine = await db.wines.get(id);
    if (!wine) return null;
    const active = await eligible(wine);
    const current = wine.wineryId && await db.wineries.get(wine.wineryId);
    // Ссылка для паспорта при скане ещё не подтверждает площадку.
    const differentSite = current?.siteAddress && wine.productionAddress &&
      key(current.siteAddress) !== key(wine.productionAddress);
    // Уточнение адреса у конкретного вина может сменить автоматическую
    // привязку. Координаты прежней площадки остаются у других вин.
    if (current && !wine.sitePending && (current.geoStatus === 'manual' || current.geoAudit ||
        (trusted(current) && !differentSite) || !wine.wineryName?.trim())) {
      return { site: current, active };
    }
    if (!wine.wineryName?.trim()) return null;
    const all = await db.wineries.toArray();
    const sites = candidates(wine, all);
    const ts = new Date().toISOString();
    const pending = !active || !!wine.pendingBackLabel;
    const { site, parent, ambiguous } = pending && sites.length
      ? { site: sites.find(s => !s.passportId) || sites[0] }
      : chooseSite(wine, sites, current && !wine.sitePending);
    if (ambiguous) {
      if (!wine.geoAmbiguous || wine.wineryId) {
        await db.wines.update(id, { wineryId: null, sitePending: false, geoAmbiguous: true, updatedAt: ts });
      }
      return null;
    }
    const selected = site || {
      id: crypto.randomUUID(), name: parent?.name || wine.wineryName,
      nameNormalized: normalizeName(parent?.name || wine.wineryName),
      country: wine.country ?? null, region: wine.region ?? null,
      passportId: parent?.id, infoStatus: 'pending',
      lat: null, lng: null, geoStatus: 'manual_needed',
      createdAt: ts, updatedAt: ts,
    };
    if (!site) await db.wineries.add(selected);
    if (!pending && wine.productionAddress && !selected.siteAddress) {
      selected.siteAddress = wine.productionAddress;
      await db.wineries.update(selected.id, { siteAddress: selected.siteAddress, updatedAt: ts });
    }
    if (selected.id !== wine.wineryId || wine.geoAmbiguous || !!wine.sitePending !== pending) {
      await db.wines.update(id, { wineryId: selected.id, geoAmbiguous: false, sitePending: pending, updatedAt: ts });
    }
    return { site: selected, active };
  });
}

// В паспорте видны вина со всех площадок, на карте — вина конкретной площадки.
export async function getPassport(siteId) {
  const site = await db.wineries.get(siteId);
  if (!site) return null;
  return (site.passportId && await db.wineries.get(site.passportId)) || site;
}

export async function winesOfProject(siteId) {
  const root = await getPassport(siteId);
  if (!root) return [];
  const ids = new Set(await db.wineries.filter(w => passportId(w) === root.id).primaryKeys());
  return db.wines.filter(w => ids.has(w.wineryId)).toArray();
}
