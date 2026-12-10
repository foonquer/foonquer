import type { ProfileLink } from '../api/users';
import styles from './LinkifiedText.module.css';

/** 프로필 링크: 이름만 보여 주고 누르면 새 창으로 주소를 연다 (소개글 아래) */
export function ProfileLinkView({ link }: { link: ProfileLink }) {
  // 서버가 http·https만 저장하지만 한 번 더 막는다
  if (!/^https?:\/\//i.test(link.url)) return null;
  return (
    <a
      className={styles.profileLink}
      href={link.url}
      target="_blank"
      rel="noopener noreferrer nofollow ugc"
    >
      🔗 {link.name}
    </a>
  );
}
