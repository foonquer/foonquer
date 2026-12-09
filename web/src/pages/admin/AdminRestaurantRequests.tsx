import { useState } from 'react';
import { Link } from 'react-router';
import {
  type AdminRestaurantRequest,
  getRestaurantRequests,
  type RestaurantRequestStatus,
  reviewRestaurantRequest,
} from '../../api/admin';
import { Button } from '../../components/Button';
import { FilterChips } from '../../components/Chips';
import { EmptyState, Loading } from '../../components/StateViews';
import { useToast } from '../../components/Toast';
import { errorMessage } from '../../lib/api';
import { formatDateTime, joinDot } from '../../lib/format';
import { REQUEST_DAYS } from '../../lib/restaurantRequest';
import { usePaged } from '../../lib/usePaged';
import { listError, moreError } from './AdminCommon';
import styles from './Admin.module.css';

const STATUS_LABEL: Record<RestaurantRequestStatus, string> = {
  PENDING: '확인 대기',
  APPROVED: '등록',
  REJECTED: '반려',
};

/** 영업시간 한 줄: "11:00~21:00 · 일 휴무" */
function hoursText(hours: AdminRestaurantRequest['businessHours']) {
  if (!hours) return null;
  const open = REQUEST_DAYS.filter(({ value }) => (hours[value] ?? []).length > 0);
  const first = open[0] && hours[open[0].value]?.[0];
  if (!first) return '매일 휴무';
  const closed = REQUEST_DAYS.filter(({ value }) => (hours[value] ?? []).length === 0);
  return joinDot([
    `${first.open}~${first.close}`,
    closed.length > 0 ? `${closed.map((d) => d.label).join('·')} 휴무` : null,
  ]);
}

/** 가게 제보 (ADMIN-19 목록, ADMIN-20 등록·반려) */
export function RestaurantRequests() {
  const [status, setStatus] = useState<RestaurantRequestStatus>('PENDING');
  const list = usePaged((page) => getRestaurantRequests({ status, page, size: 20 }), [status]);
  return (
    <section aria-label="가게 제보">
      <FilterChips
        label="제보 상태"
        value={status}
        onChange={setStatus}
        options={(Object.keys(STATUS_LABEL) as RestaurantRequestStatus[]).map((value) => ({
          value,
          label: STATUS_LABEL[value],
        }))}
      />
      <div className={styles.toolbar}>
        <span>
          {list.totalCount}건 · {status === 'PENDING' ? '오래된 순' : '최근 처리 순'}
        </span>
      </div>
      {list.error !== undefined && list.items.length === 0 ? (
        listError(list.error, list.reload)
      ) : list.loading && list.items.length === 0 ? (
        <Loading />
      ) : list.items.length === 0 ? (
        <EmptyState title={`${STATUS_LABEL[status]} 제보가 없어요`} />
      ) : (
        <ul className={styles.cards}>
          {list.items.map((r) => (
            <li key={r.requestId}>
              <RequestCard
                request={r}
                onDone={(next) => list.update((x) => x.requestId === r.requestId, next)}
              />
            </li>
          ))}
        </ul>
      )}
      {list.error !== undefined && list.items.length > 0 && moreError(list.error, list.retry)}
      {list.hasNext && (
        <Button variant="white" size="sm" onClick={list.loadMore} disabled={list.loading}>
          더 보기
        </Button>
      )}
    </section>
  );
}

function RequestCard({
  request: r,
  onDone,
}: {
  request: AdminRestaurantRequest;
  onDone: (next: AdminRestaurantRequest) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(r.name);
  const [address, setAddress] = useState(r.roadAddress);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (action: 'APPROVE' | 'REJECT') => {
    setBusy(true);
    try {
      const result = await reviewRestaurantRequest(
        r.requestId,
        action === 'APPROVE'
          ? {
              action,
              name: name.trim() !== r.name ? name.trim() : undefined,
              roadAddress: address.trim() !== r.roadAddress ? address.trim() : undefined,
            }
          : { action, rejectReason: reason.trim() },
      );
      toast({ message: action === 'APPROVE' ? '가게를 등록했어요' : '반려했어요', check: true });
      onDone({
        ...r,
        name: name.trim(),
        roadAddress: address.trim(),
        status: result.status,
        restaurantId: result.restaurantId,
        rejectReason: action === 'REJECT' ? reason.trim() : null,
      });
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // 카카오맵에서 같은 가게인지 보기 (장소 ID가 있으면 그 장소, 없으면 누른 자리)
  const mapUrl = r.kakaoPlaceId
    ? `https://place.map.kakao.com/${r.kakaoPlaceId}`
    : `https://map.kakao.com/link/map/${encodeURIComponent(r.name)},${r.lat},${r.lng}`;

  return (
    <article className={styles.card} aria-label={`가게 제보 ${r.requestId}`}>
      <p className={styles.cardHead}>
        <span className={styles.kind}>{STATUS_LABEL[r.status]}</span>
        <strong>{r.name}</strong>
        <span className={styles.meta}>{r.categoryName}</span>
      </p>
      <p className={styles.body}>
        {[r.roadAddress, hoursText(r.businessHours), r.menu ? `대표 메뉴 ${r.menu}` : null, r.memo]
          .filter(Boolean)
          .join('\n')}
      </p>
      {r.photoUrl && <img src={r.photoUrl} alt={`${r.name} 가게 사진`} className={styles.photo} />}
      <p className={styles.meta}>
        {joinDot([
          `${r.user.nickname ?? '탐험가'} 제보`,
          formatDateTime(r.requestedAt),
          r.reviewedAt ? `${formatDateTime(r.reviewedAt)} 처리` : null,
        ])}{' '}
        ·{' '}
        <a href={mapUrl} target="_blank" rel="noreferrer">
          카카오맵에서 보기
        </a>
      </p>
      {r.status === 'APPROVED' && r.restaurantId !== null && (
        <Link to={`/restaurants/${r.restaurantId}`}>등록된 가게 보기 ›</Link>
      )}
      {r.status === 'REJECTED' && r.rejectReason && (
        <p className={styles.body}>반려 사유 · {r.rejectReason}</p>
      )}
      {r.status === 'PENDING' && (
        <>
          <label className={styles.field}>
            <span className={styles.label}>등록할 이름</span>
            <input
              className={styles.input}
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>등록할 주소</span>
            <input
              className={styles.input}
              value={address}
              maxLength={255}
              onChange={(e) => setAddress(e.target.value)}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>반려 사유 (반려할 때만)</span>
            <input
              className={styles.input}
              value={reason}
              maxLength={255}
              placeholder="예) 폐업한 가게예요"
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <div className={styles.actions}>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || reason.trim() === ''}
              onClick={() => run('REJECT')}
            >
              반려
            </Button>
            <Button
              size="sm"
              disabled={busy || name.trim() === '' || address.trim() === ''}
              onClick={() => run('APPROVE')}
            >
              등록 (+50P)
            </Button>
          </div>
        </>
      )}
    </article>
  );
}
