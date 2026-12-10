import type { ProfileLink } from '../api/users';
import styles from './LinkifiedText.module.css';

/** 프로필 링크들: 이름만 보여 주고 누르면 새 창으로 주소를 연다 (소개글 아래) */
export function ProfileLinksView({ links }: { links: ProfileLink[] | undefined }) {
  // 서버가 http·https만 저장하지만 한 번 더 막는다 (배포 중 옛 서버 응답엔 links가 없을 수 있다)
  const safe = (links ?? []).filter((l) => /^https?:\/\//i.test(l.url));
  if (safe.length === 0) return null;
  return (
    <span className={styles.profileLinks}>
      {safe.map((l) => (
        <a
          key={l.url + l.name}
          className={styles.profileLink}
          href={l.url}
          target="_blank"
          rel="noopener noreferrer nofollow ugc"
        >
          🔗 {l.name}
        </a>
      ))}
    </span>
  );
}
