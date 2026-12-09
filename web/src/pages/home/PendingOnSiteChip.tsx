import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { pendingOnSite } from '../../lib/pendingOnSite';
import styles from './HomePage.module.css';

/** 남은 분 (올림). 대기가 끝났으면 0 */
const minutesLeft = (readyAt: number | undefined, now: number) =>
  Math.ceil(Math.max(0, (readyAt ?? 0) - now) / 60_000);

/**
 * 위치만 확인해 두고 사진은 아직인 현장인증 (홈 지도 위).
 * 인증 화면을 나가도 대기 시간은 서버 기준으로 계속 흐르니, 남은 시간을 보여 주고 다 되면 바로 사진으로 보낸다
 */
export function PendingOnSiteChip() {
  const [now, setNow] = useState(() => Date.now());
  const pending = pendingOnSite.get();
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!pending) return null;
  const left = minutesLeft(pending.check.readyAt, now);
  return (
    <Link
      to={`/visits/new/on-site?restaurantId=${pending.restaurantId}`}
      className={styles.pendingChip}
      data-ready={left === 0}
    >
      {left > 0
        ? `${pending.restaurantName} · ${left}분 뒤 사진 인증`
        : `${pending.restaurantName} · 지금 사진 올리고 정복하기 ›`}
    </Link>
  );
}
