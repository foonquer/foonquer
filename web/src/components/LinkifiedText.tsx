import styles from './LinkifiedText.module.css';

// http(s):// 또는 www.로 시작하는 주소 (끝의 마침표·쉼표·괄호는 주소에서 뺀다)
const URL_PATTERN = /((?:https?:\/\/|www\.)[^\s<>"']+[^\s<>"'.,;:!?)\]])/gi;

/** 주소를 누르면 새 창으로 여는 링크로 바꿔 보여 준다 (소개글). http·https만 링크로 만든다 */
export function LinkifiedText({ text }: { text: string }) {
  const parts = text.split(URL_PATTERN);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <a
            key={i}
            className={styles.link}
            href={/^https?:\/\//i.test(part) ? part : `https://${part}`}
            target="_blank"
            rel="noopener noreferrer nofollow ugc"
            onClick={(e) => e.stopPropagation()}
          >
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}
