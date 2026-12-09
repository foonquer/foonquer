import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  type AdminInquiry,
  type AdminReport,
  answerInquiry,
  releaseMapae,
  getInquiries,
  getReports,
  processReport,
  type ReportAction,
  type ReportStatus,
} from '../../api/admin';
import { REPORT_REASONS } from '../../api/profile';
import { OBJECTION_REASONS, OWNER_RELATIONS } from '../../api/mapae';
import { inquiryCategoryLabel } from '../../api/support';
import { AppHeader } from '../../components/AppHeader';
import { Button } from '../../components/Button';
import { FilterChips } from '../../components/Chips';
import { Dialog } from '../../components/Dialog';
import { Screen } from '../../components/Screen';
import { EmptyState, Loading } from '../../components/StateViews';
import { useToast } from '../../components/Toast';
import { errorMessage } from '../../lib/api';
import { formatDateTime, formatScore, joinDot } from '../../lib/format';
import { usePaged } from '../../lib/usePaged';
import { listError, moreError } from './AdminCommon';
import { Faqs, Notices, Terms } from './AdminContent';
import { Members } from './AdminMembers';
import { RestaurantRequests } from './AdminRestaurantRequests';
import styles from './Admin.module.css';
import { StarIcon } from '../../components/StarRating';

const ANSWER_MAX = 1000;

const REASON = Object.fromEntries(REPORT_REASONS.map((r) => [r.value, r.label]));
const REVIEW_STATUS = {
  VISIBLE: '보이는 중',
  HIDDEN: '블라인드',
  FAKE: '허위 판정',
  DELETED: '삭제됨',
};
const MEMBER_STATUS = {
  PENDING: '가입 중',
  ACTIVE: '활동 중',
  SUSPENDED: '이용 정지',
  WITHDRAWN: '탈퇴',
};

/** 조치마다 버튼 이름과 확인창 설명 (서버 ADMIN-02와 같다) */
const ACTIONS: Record<ReportAction, { label: string; effect: string }> = {
  HIDE_REVIEW: { label: '블라인드', effect: '리뷰를 가리고 작성자 신뢰 온도를 3° 내려요.' },
  FAKE_REVIEW: {
    label: '허위 판정',
    effect: '리뷰를 허위로 판정하고 작성자 신뢰 온도를 5° 내려요.',
  },
  SUSPEND_MEMBER: {
    label: '이용 정지',
    effect: '이 탐험가는 앱을 쓸 수 없게 되고 신뢰 온도가 3° 내려가요.',
  },
  REJECT: { label: '반려', effect: '이 신고만 문제없음으로 끝내요.' },
};

const TABS = [
  ['reports', '신고', Reports],
  ['inquiries', '1:1 문의', Inquiries],
  ['restaurant-requests', '가게 제보', RestaurantRequests],
  ['notices', '공지', Notices],
  ['faqs', 'FAQ', Faqs],
  ['terms', '약관', Terms],
  ['members', '회원', Members],
] as const;

/**
 * 운영 관리 /admin?tab=… — 신고 처리(ADMIN-01·02), 1:1 문의 답변(ADMIN-08·09),
 * 가게 제보(ADMIN-19·20), 공지·FAQ(ADMIN-10~13·17·18), 약관 새 버전(ADMIN-14), 회원(ADMIN-15·16). 운영자만
 */
export function AdminPage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find(([value]) => value === params.get('tab'))?.[0] ?? 'reports';
  // 탭이 가로로 넘치므로 고른 탭(주소로 바로 들어온 경우 포함)이 보이게 민다
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selected.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [tab]);
  return (
    <Screen>
      <AppHeader title="운영 관리" />
      <div className={styles.content}>
        <div className={styles.tabs} role="tablist" aria-label="운영 관리">
          {TABS.map(([value, label]) => (
            <button
              key={value}
              ref={tab === value ? selected : undefined}
              id={`admin-tab-${value}`}
              type="button"
              role="tab"
              aria-selected={tab === value}
              aria-controls={`admin-panel-${value}`}
              onClick={() => setParams({ tab: value }, { replace: true })}
            >
              {label}
            </button>
          ))}
        </div>
        {/* 패널 자리는 모두 두고(aria-controls가 가리키게) 고른 탭만 내용을 부른다 */}
        {TABS.map(([value, , Panel]) => (
          <div
            key={value}
            id={`admin-panel-${value}`}
            role="tabpanel"
            aria-labelledby={`admin-tab-${value}`}
            hidden={tab !== value}
          >
            {tab === value && <Panel />}
          </div>
        ))}
      </div>
    </Screen>
  );
}

function Reports() {
  const toast = useToast();
  const [status, setStatus] = useState<ReportStatus>('PENDING');
  const [target, setTarget] = useState<'ALL' | 'REVIEW' | 'MEMBER'>('ALL');
  const [asking, setAsking] = useState<{ report: AdminReport; action: ReportAction } | null>(null);
  const [busy, setBusy] = useState(false);
  // 처리한 신고("report:id")와 함께 끝난 같은 대상("REVIEW:id")은 새 목록이 오기 전에도 다시 처리하지 못하게 (409)
  const [done, setDone] = useState<string[]>([]);
  const isDone = (r: AdminReport) =>
    done.includes(`report:${r.reportId}`) || done.includes(`${r.targetType}:${r.targetId}`);
  const list = usePaged(
    (page) =>
      getReports({
        status,
        targetType: target === 'ALL' ? undefined : target,
        page,
        size: 20,
      }),
    [status, target],
  );

  const run = async () => {
    if (!asking) return;
    setBusy(true);
    try {
      const result = await processReport(asking.report.reportId, asking.action);
      toast({
        message:
          result.closedCount > 1
            ? `${ACTIONS[asking.action].label} 처리했어요 · 같은 대상 신고 ${result.closedCount}건을 함께 끝냈어요`
            : `${ACTIONS[asking.action].label} 처리했어요`,
        check: true,
      });
      const r = asking.report;
      setDone((d) => [
        ...d,
        result.closedCount > 1 ? `${r.targetType}:${r.targetId}` : `report:${r.reportId}`,
      ]);
      setAsking(null);
      list.reload();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="신고">
      <FilterChips
        label="신고 상태"
        value={status}
        onChange={setStatus}
        options={[
          { value: 'PENDING', label: '처리 전' },
          { value: 'DONE', label: '조치 완료' },
          { value: 'REJECTED', label: '반려' },
        ]}
      />
      <div className={styles.toolbar}>
        <span>{list.totalCount}건 · 오래된 순</span>
        <select
          aria-label="신고 대상"
          className={styles.select}
          value={target}
          onChange={(e) => setTarget(e.target.value as typeof target)}
        >
          <option value="ALL">전체</option>
          <option value="REVIEW">리뷰</option>
          <option value="MEMBER">탐험가</option>
        </select>
      </div>
      {list.error !== undefined && list.items.length === 0 ? (
        listError(list.error, list.reload)
      ) : list.loading && list.items.length === 0 ? (
        <Loading />
      ) : list.items.length === 0 ? (
        <EmptyState title="신고가 없어요" />
      ) : (
        <ul className={styles.cards}>
          {list.items.map((r) => (
            <li key={r.reportId}>
              <ReportCard
                report={r}
                done={isDone(r)}
                onAction={(action) => setAsking({ report: r, action })}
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
      <Dialog
        open={asking !== null}
        title={asking ? `${ACTIONS[asking.action].label}할까요?` : ''}
        description={
          asking
            ? [
                ACTIONS[asking.action].effect,
                asking.action !== 'REJECT' && asking.report.pendingCount > 1
                  ? `같은 대상의 처리 전 신고 ${asking.report.pendingCount}건이 함께 끝나요.`
                  : '',
              ].filter(Boolean)
            : []
        }
        confirmLabel={asking ? ACTIONS[asking.action].label : ''}
        busy={busy}
        onCancel={() => setAsking(null)}
        onConfirm={run}
      />
    </section>
  );
}

function ReportCard({
  report: r,
  done,
  onAction,
}: {
  report: AdminReport;
  /** 방금 처리해서 새 목록을 기다리는 중 */
  done: boolean;
  onAction: (action: ReportAction) => void;
}) {
  const actions: ReportAction[] =
    r.targetType === 'REVIEW'
      ? ['HIDE_REVIEW', 'FAKE_REVIEW', 'REJECT']
      : ['SUSPEND_MEMBER', 'REJECT'];
  return (
    <article className={styles.card} aria-label={`신고 ${r.reportId}`}>
      <p className={styles.cardHead}>
        <span className={styles.kind}>
          {r.targetType === 'REVIEW' ? '리뷰 신고' : '탐험가 신고'}
        </span>
        <strong>{REASON[r.reason] ?? r.reason}</strong>
      </p>
      {r.review && (
        <Link to={`/reviews/${r.review.reviewId}`} className={styles.target}>
          <span className={styles.targetMeta}>
            {joinDot([r.review.restaurant.name, r.review.author.nickname ?? '탐험가'])} · 맛{' '}
            <StarIcon />{' '}
            {joinDot([formatScore(r.review.overallScore), REVIEW_STATUS[r.review.status]])}
          </span>
          {r.review.content && <span className={styles.targetText}>{r.review.content}</span>}
        </Link>
      )}
      {r.member && (
        <Link to={`/users/${r.member.userId}`} className={styles.target}>
          <span className={styles.targetMeta}>
            {joinDot([
              r.member.nickname ?? '탐험가',
              MEMBER_STATUS[r.member.status],
              `신뢰 온도 ${r.member.trustTemp.toFixed(1)}°`,
            ])}
          </span>
        </Link>
      )}
      {!r.review && !r.member && <p className={styles.targetMeta}>대상을 찾을 수 없어요</p>}
      {r.detail && <p className={styles.detail}>“{r.detail}”</p>}
      <p className={styles.meta}>
        {joinDot([
          `신고한 사람 ${r.reporter.nickname ?? '탐험가'}`,
          formatDateTime(r.regDate),
          r.status === 'PENDING' && r.pendingCount > 1
            ? `같은 대상 신고 ${r.pendingCount}건`
            : null,
          r.processedAt ? `${formatDateTime(r.processedAt)} 처리` : null,
        ])}
      </p>
      {r.status === 'PENDING' &&
        (done ? (
          <p className={styles.meta}>처리했어요</p>
        ) : (
          <div className={styles.actions}>
            {actions.map((a) => (
              <Button
                key={a}
                size="sm"
                variant={a === 'REJECT' ? 'outline' : 'primary'}
                onClick={() => onAction(a)}
              >
                {ACTIONS[a].label}
              </Button>
            ))}
          </div>
        ))}
    </article>
  );
}

function Inquiries() {
  const [status, setStatus] = useState<'WAITING' | 'ANSWERED'>('WAITING');
  const list = usePaged((page) => getInquiries({ status, page, size: 20 }), [status]);
  return (
    <section aria-label="1:1 문의">
      <FilterChips
        label="문의 상태"
        value={status}
        onChange={setStatus}
        options={[
          { value: 'WAITING', label: '답변 전' },
          { value: 'ANSWERED', label: '답변 완료' },
        ]}
      />
      <div className={styles.toolbar}>
        <span>{list.totalCount}건 · 오래된 순</span>
      </div>
      {list.error !== undefined && list.items.length === 0 ? (
        listError(list.error, list.reload)
      ) : list.loading && list.items.length === 0 ? (
        <Loading />
      ) : list.items.length === 0 ? (
        <EmptyState
          title={status === 'WAITING' ? '답변할 문의가 없어요' : '답변한 문의가 없어요'}
        />
      ) : (
        <ul className={styles.cards}>
          {list.items.map((i) => (
            <li key={i.inquiryId}>
              <InquiryCard
                inquiry={i}
                // 답변 전 목록에서는 답하면 빼고, 답변 완료 목록에서는 고친 답을 그 자리에 둔다.
                // 다음 쪽이 있으면 서버 쪽 번호가 한 칸씩 당겨져 "더 보기"에서 한 건을 건너뛰므로 처음부터 다시 부른다
                onAnswered={(answer) => {
                  if (status !== 'WAITING') {
                    list.update((x) => x.inquiryId === i.inquiryId, { ...i, answer });
                  } else if (list.hasNext) {
                    list.reload();
                  } else {
                    list.edit((page) => ({
                      ...page,
                      items: page.items.filter((x) => x.inquiryId !== i.inquiryId),
                      totalCount: Math.max(0, page.totalCount - 1),
                    }));
                  }
                }}
                onReleased={() =>
                  list.update((x) => x.inquiryId === i.inquiryId, { ...i, activeMapaeId: null })
                }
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

function InquiryCard({
  inquiry: i,
  onAnswered,
  onReleased,
}: {
  inquiry: AdminInquiry;
  onAnswered: (answer: string) => void;
  onReleased: () => void;
}) {
  const toast = useToast();
  const [answer, setAnswer] = useState(i.answer ?? '');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const result = await answerInquiry(i.inquiryId, answer.trim());
      toast({
        message: result.notified ? '답변을 보내고 알림을 보냈어요' : '답변을 고쳤어요',
        check: true,
      });
      onAnswered(answer.trim());
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  // 사장님 이의제기를 확인했으면 그 가게의 마패를 바로 해제한다 (ADMIN-07)
  const release = async () => {
    if (i.activeMapaeId === null || !i.mapaeObjection) return;
    setBusy(true);
    try {
      const reason = OBJECTION_REASONS.find((o) => o.value === i.mapaeObjection?.reason)?.label;
      await releaseMapae(
        i.activeMapaeId,
        `사장님 이의제기 #${i.inquiryId}: ${reason ?? ''}`.trim(),
      );
      toast({ message: '마패를 해제했어요', check: true });
      onReleased();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const fieldId = `answer-${i.inquiryId}`;
  return (
    <article className={styles.card} aria-label={`문의 ${i.inquiryId}`}>
      <p className={styles.cardHead}>
        <span className={styles.kind}>{inquiryCategoryLabel(i.category)}</span>
        <strong>{i.user.nickname ?? '탐험가'}</strong>
      </p>
      {i.mapaeObjection && (
        <p className={styles.meta}>
          {joinDot([
            i.mapaeObjection.restaurant?.name,
            OWNER_RELATIONS.find((o) => o.value === i.mapaeObjection?.relation)?.label,
            OBJECTION_REASONS.find((o) => o.value === i.mapaeObjection?.reason)?.label,
          ])}
        </p>
      )}
      {i.mapaeObjection && i.activeMapaeId !== null && (
        <Button size="sm" variant="white" onClick={release} disabled={busy}>
          가게 마패 해제하기
        </Button>
      )}
      <p className={styles.body}>{i.content}</p>
      {i.imageUrl && <img src={i.imageUrl} alt="문의에 붙인 사진" className={styles.photo} />}
      <p className={styles.meta}>
        {joinDot([
          formatDateTime(i.regDate),
          i.refVisitId ? `방문 인증 #${i.refVisitId}` : null,
          i.answeredAt ? `${formatDateTime(i.answeredAt)} 답변` : null,
        ])}
      </p>
      <label htmlFor={fieldId} className={styles.label}>
        답변
      </label>
      <textarea
        id={fieldId}
        className={styles.textarea}
        maxLength={ANSWER_MAX}
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        placeholder="문의한 탐험가에게 보낼 답변을 적어 주세요"
      />
      <span className={styles.counter}>
        {answer.length} / {ANSWER_MAX}
      </span>
      <Button
        size="sm"
        onClick={send}
        disabled={busy || answer.trim().length === 0 || answer.trim() === (i.answer ?? '')}
      >
        {i.status === 'WAITING' ? '답변 보내기' : '답변 고치기'}
      </Button>
    </article>
  );
}
