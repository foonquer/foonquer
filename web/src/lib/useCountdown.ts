import { useEffect, useState } from 'react';

/** 이 시각(기기 시계 ms)까지 남은 초. 0이 될 때까지 1초마다 줄어든다 */
export function useCountdown(until: number) {
  const left = () => Math.max(0, Math.ceil((until - Date.now()) / 1000));
  const [sec, setSec] = useState(left);
  useEffect(() => {
    const tick = () => setSec(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    tick();
    if (until <= Date.now()) return;
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [until]);
  return sec;
}

/** 초 → "09:42" */
export const mmss = (sec: number) =>
  `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
