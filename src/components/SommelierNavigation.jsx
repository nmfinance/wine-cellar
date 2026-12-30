import { createContext, useContext, useLayoutEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import TasteProfileSheet from './TasteProfileSheet.jsx';

const OpenSommelier = createContext(null);
export const useOpenSommelier = () => useContext(OpenSommelier);

// Диалог и исходный экран остаются на месте, пока читаем карточку.
// В истории только идентификаторы шагов. Записи, фото и черновики туда не попадают.
export default function SommelierNavigation({ Screens }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [visit, setVisit] = useState(null);

  function open(initialEvent) {
    const id = crypto.randomUUID();
    setVisit({ id, origin: location, initialEvent, scroll: window.scrollY });
    navigate(location, { state: { sommelier: id } });
  }

  const visible = !!visit && location.state?.sommelier === visit.id;
  const covered = !!visit && !visible && location.key !== visit.origin.key &&
    /^\/(wine|tasting|winery|map)(\/|$)/.test(location.pathname);
  const active = visible || covered;
  const step = visible ? location.state : visit?.step;
  useLayoutEffect(() => {
    // При уходе по ссылке запоминаем последний шаг до возврата в диалог.
    if (visible && visit.step !== step) setVisit({ ...visit, step });
    if (!active && visit?.step) setVisit(null);
  }, [active, visible, visit, step]);
  useLayoutEffect(() => {
    if (covered) window.scrollTo(0, 0);
    if (visible) window.scrollTo(0, visit.scroll);
  }, [covered, visible, visit?.scroll]);

  // У карточки своя ветка маршрутов, включая переходы из паспорта в вино.
  return <OpenSommelier.Provider value={open}>
    <div hidden={covered}>
      <Screens location={active ? visit.origin : location} />
    </div>
    {active && <TasteProfileSheet key={visit.id} visible={visible} initialEvent={visit.initialEvent} step={step} />}
    {covered && <SommelierNavigation Screens={Screens} />}
  </OpenSommelier.Provider>;
}
