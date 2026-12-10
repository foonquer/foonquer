import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  AGE_LABEL,
  BIO_MAX,
  changeProfileImage,
  checkNickname,
  GENDER_LABEL,
  getMe,
  NICKNAME_MAX,
  NICKNAME_PATTERN,
  PROFILE_IMAGE_ACCEPT,
  PROFILE_LINK_MAX,
  removeProfileImage,
  updateProfile,
  type AgeGroup,
  type Gender,
  type MyProfile,
  type ProfileLink,
} from '../../api/users';
import { AppHeader } from '../../components/AppHeader';
import { BottomSheet } from '../../components/BottomSheet';
import { Button } from '../../components/Button';
import { ChoiceGroup } from '../../components/ChoiceGroup';
import { getHomeSummary } from '../../api/home';
import { MukkaebiAvatar } from '../../components/Mukkaebi';
import { Screen } from '../../components/Screen';
import { EmptyState, Loading } from '../../components/StateViews';
import { TextField, type FieldStatus } from '../../components/TextField';
import { useToast } from '../../components/Toast';
import { ApiError, errorMessage } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import { useMyLook } from '../../lib/myLook';
import { wearingOf } from '../../lib/wearing';
import styles from './ProfileEditPage.module.css';

const GENDERS = (['F', 'M', 'N'] as const).map((value) => ({ value, label: GENDER_LABEL[value] }));
// 프로필 수정은 한 줄에 5칸이라 "50대+"로 줄여 쓴다 (Figma)
const AGES = ([10, 20, 30, 40, 50] as const).map((value) => ({
  value,
  label: value === 50 ? '50대+' : AGE_LABEL[value],
}));

/** 닉네임을 쓰다 멈추면 이만큼 뒤에 중복 확인 (ms) */
const CHECK_DELAY_MS = 400;

/** 프로필 수정 /me/profile (USER-04 → USER-05, 사진은 USER-02·06·07로 바로 바꾼다) */
export function ProfileEditPage() {
  const me = useAsync(getMe, []);
  if (me.error) {
    return (
      <Screen>
        <AppHeader title="프로필 수정" />
        <EmptyState title={errorMessage(me.error)} onRetry={me.reload} />
      </Screen>
    );
  }
  if (!me.data) {
    return (
      <Screen>
        <AppHeader title="프로필 수정" />
        <Loading />
      </Screen>
    );
  }
  return <ProfileForm me={me.data} />;
}

type Check = { nickname: string; status: FieldStatus; message: string };

function ProfileForm({ me }: { me: MyProfile }) {
  const navigate = useNavigate();
  // 사진이 없을 때 보여 줄 내 먹깨비 (내 정보·내 프로필과 같은 꾸민 모습, HOME-01)
  const homeSummary = useAsync(getHomeSummary, []);
  const look = useMyLook(homeSummary.data?.mukkaebi);
  const toast = useToast();
  const [nickname, setNickname] = useState(me.nickname ?? '');
  const [gender, setGender] = useState<Gender | null>(me.gender);
  const [ageGroup, setAgeGroup] = useState<AgeGroup | null>(me.ageGroup);
  const [bio, setBio] = useState(me.bio ?? '');
  // 배포 순서상 서버가 아직 links를 안 줄 수 있다 (웹이 먼저 배포된 몇 분)
  const myLinks: ProfileLink[] = me.links ?? [];
  const [linkRows, setLinkRows] = useState(myLinks.length > 0 ? myLinks : [{ url: '', name: '' }]);
  const [check, setCheck] = useState<Check | null>(null);
  const [saving, setSaving] = useState(false);
  const [photo, setPhoto] = useState(me.profileImageUrl);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const bioId = useId();

  const value = nickname.trim();
  const nicknameChanged = value !== me.nickname;
  // 30일 제한: 다시 바꿀 수 있는 날이 남아 있으면 닉네임은 고칠 수 없다
  const nicknameLocked = me.nicknameChangeableAt !== null;

  useEffect(() => {
    if (!nicknameChanged || !value) return;
    // 지난 입력의 응답이 늦게 와도 지금 화면에 쓰지 않는다
    let alive = true;
    const timer = setTimeout(() => {
      if (value.length < 2 || value.length > NICKNAME_MAX) {
        setCheck({ nickname: value, status: 'error', message: '닉네임은 2~10자로 입력해 주세요.' });
        return;
      }
      if (!NICKNAME_PATTERN.test(value)) {
        setCheck({
          nickname: value,
          status: 'error',
          message: '닉네임은 한글·영문·숫자만 쓸 수 있어요.',
        });
        return;
      }
      checkNickname(value).then(
        ({ data, message }) =>
          alive &&
          setCheck({
            nickname: value,
            status: data.available ? 'ok' : 'error',
            message: message.replace(/\.$/, ''),
          }),
        (err: unknown) =>
          alive && setCheck({ nickname: value, status: 'error', message: errorMessage(err) }),
      );
    }, CHECK_DELAY_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [value, nicknameChanged]);

  const current = nicknameChanged && check?.nickname === value ? check : null;
  // 프로필 링크: 주소·이름을 둘 다 비운 줄은 빼고, 하나만 있거나 주소가 http(s)가 아니면 저장하지 않는다
  const linkRowsTrimmed = linkRows.map((l) => ({ url: l.url.trim(), name: l.name.trim() }));
  const linkErrors = linkRowsTrimmed.map((l) =>
    !l.url && !l.name
      ? null
      : !/^https?:\/\/\S+$/i.test(l.url)
        ? 'https://로 시작하는 주소를 적어 주세요'
        : !l.name
          ? '링크에 보여 줄 이름을 적어 주세요'
          : null,
  );
  const hasLinkError = linkErrors.some((e) => e !== null);
  const links = linkRowsTrimmed.filter((l) => l.url || l.name);
  const linkChanged = JSON.stringify(links) !== JSON.stringify(myLinks);
  const setLinkRow = (i: number, patch: Partial<{ url: string; name: string }>) =>
    setLinkRows((rows) => rows.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const removeLinkRow = (i: number) =>
    setLinkRows((rows) =>
      rows.length > 1 ? rows.filter((_, j) => j !== i) : [{ url: '', name: '' }],
    );
  const changes = {
    ...(nicknameChanged ? { nickname: value } : {}),
    ...(gender && gender !== me.gender ? { gender } : {}),
    ...(ageGroup && ageGroup !== me.ageGroup ? { ageGroup } : {}),
    ...(bio.trim() !== (me.bio ?? '') ? { bio: bio.trim() || null } : {}),
    ...(linkChanged ? { links } : {}),
  };
  const dirty = Object.keys(changes).length > 0;
  const canSave =
    dirty && (!nicknameChanged || current?.status === 'ok') && !hasLinkError && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const { message } = await updateProfile(changes);
      toast(message.replace(/\.$/, ''));
      navigate('/me', { replace: true });
    } catch (err) {
      if (
        err instanceof ApiError &&
        ['NICKNAME_DUPLICATE', 'NICKNAME_CHANGE_TOO_SOON', 'INVALID_NICKNAME'].includes(err.code)
      ) {
        setCheck({ nickname: value, status: 'error', message: err.message.replace(/\.$/, '') });
      } else {
        toast(errorMessage(err));
      }
      setSaving(false);
    }
  };

  // 사진은 저장 버튼과 따로 고르는 즉시 바꾼다
  const applyPhoto = async (run: () => ReturnType<typeof removeProfileImage>) => {
    setPhotoOpen(false);
    setPhotoBusy(true);
    try {
      const { data, message } = await run();
      setPhoto(data.profileImageUrl);
      toast(message.replace(/\.$/, ''));
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setPhotoBusy(false);
    }
  };

  const regions = me.localRegions;
  const regionText = regions[0]
    ? `${regions[0].sigunguName} ${regions[0].dongName}${regions.length > 1 ? ` 외 ${regions.length - 1}곳` : ''}`
    : '내 동네를 골라 주세요';

  return (
    <Screen
      footer={
        <Button onClick={save} disabled={!canSave}>
          저장하기
        </Button>
      }
    >
      <AppHeader
        title="프로필 수정"
        right={
          <button type="button" className={styles.saveText} onClick={save} disabled={!canSave}>
            저장
          </button>
        }
      />
      <div className={styles.content}>
        <div className={styles.avatar}>
          {photo ? (
            <img src={photo} alt="내 프로필 사진" className={styles.photo} />
          ) : (
            <MukkaebiAvatar
              size={88}
              stage={look?.stage}
              wearing={look ? wearingOf(look) : undefined}
              pending={!look && !homeSummary.error}
            />
          )}
          <button
            type="button"
            className={styles.avatarChange}
            aria-label="프로필 사진 변경"
            onClick={() => setPhotoOpen(true)}
            disabled={photoBusy}
          >
            {photoBusy ? '바꾸는 중' : '변경'}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept={PROFILE_IMAGE_ACCEPT}
            hidden
            data-testid="profile-photo-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void applyPhoto(() => changeProfileImage(file));
            }}
          />
        </div>

        <TextField
          label="닉네임"
          value={nickname}
          onChange={setNickname}
          maxLength={NICKNAME_MAX}
          readOnly={nicknameLocked}
          right={
            <span className={styles.counter}>
              {value.length}/{NICKNAME_MAX}
            </span>
          }
          status={current?.status ?? 'default'}
          message={
            current?.message ??
            (nicknameLocked
              ? `닉네임은 ${formatDate(me.nicknameChangeableAt)}부터 바꿀 수 있어요`
              : '닉네임은 30일에 한 번 바꿀 수 있어요')
          }
          messageStatus={current ? undefined : 'default'}
        />

        <div className={styles.field}>
          <label htmlFor={bioId} className={styles.fieldLabel}>
            소개글
          </label>
          <div className={styles.bioBox}>
            <textarea
              id={bioId}
              className={styles.bio}
              placeholder="예: 국밥 · 칼국수 위주로 다녀요"
              value={bio}
              onChange={(e) => setBio([...e.target.value].slice(0, BIO_MAX).join(''))}
            />
            <span className={styles.counter}>
              {[...bio].length}/{BIO_MAX}
            </span>
          </div>
          <p className={styles.hint}>
            SNS 아이디나 블로그 주소도 적을 수 있어요 · https://로 시작하는 주소는 누르면 열려요
          </p>
        </div>

        <div className={styles.field}>
          <span className={styles.fieldLabel}>
            링크 ({links.length}/{PROFILE_LINK_MAX})
          </span>
          {linkRows.map((l, i) => {
            const error = linkErrors[i];
            const urlEmpty = !l.url.trim();
            return (
              <div key={i} className={styles.linkRow}>
                <div className={styles.linkHead}>
                  <span className={styles.linkNo}>링크 {i + 1}</span>
                  {(linkRows.length > 1 || l.url || l.name) && (
                    <button
                      type="button"
                      className={styles.linkRemove}
                      onClick={() => removeLinkRow(i)}
                      aria-label={`링크 ${i + 1} 지우기`}
                    >
                      지우기
                    </button>
                  )}
                </div>
                <TextField
                  aria-label={`링크 ${i + 1} 주소`}
                  value={l.url}
                  onChange={(v) => setLinkRow(i, { url: v })}
                  maxLength={255}
                  inputMode="url"
                  placeholder="https://blog.naver.com/…"
                  status={error && !urlEmpty ? 'error' : undefined}
                  message={error && !urlEmpty ? error : undefined}
                />
                <TextField
                  aria-label={`링크 ${i + 1} 이름`}
                  value={l.name}
                  onChange={(v) => setLinkRow(i, { name: [...v].slice(0, 20).join('') })}
                  placeholder="보여 줄 이름 (예: 내 블로그)"
                  status={error && urlEmpty ? 'error' : undefined}
                  message={error && urlEmpty ? error : undefined}
                />
              </div>
            );
          })}
          {linkRows.length < PROFILE_LINK_MAX && (
            <button
              type="button"
              className={styles.linkAdd}
              onClick={() => setLinkRows((rows) => [...rows, { url: '', name: '' }])}
            >
              + 링크 추가
            </button>
          )}
          <p className={styles.hint}>프로필에는 이름만 보이고, 누르면 링크 주소로 가요</p>
        </div>

        <ChoiceGroup
          label="성별"
          options={GENDERS}
          value={gender}
          onChange={setGender}
          columns={3}
          size="sm"
          height={46}
        />
        <ChoiceGroup
          label="나이대"
          options={AGES}
          value={ageGroup}
          onChange={setAgeGroup}
          columns={5}
          size="sm"
          height={44}
        />

        <div className={styles.field}>
          <p className={styles.fieldLabel}>내 동네</p>
          <Link to="/me/regions" className={styles.regionRow}>
            <span>{regionText}</span>
            <span className={styles.regionChange}>변경</span>
          </Link>
          <p className={styles.info}>
            {'내 동네는 최대 2곳까지 고를 수 있고,\n고른 동네에서 쓴 리뷰에는 ‘로컬’이 표시돼요'}
          </p>
        </div>
      </div>

      <BottomSheet open={photoOpen} onClose={() => setPhotoOpen(false)} label="프로필 사진">
        <p className={styles.sheetTitle}>프로필 사진</p>
        <button
          type="button"
          className={styles.sheetRow}
          onClick={() => {
            setPhotoOpen(false);
            fileInput.current?.click();
          }}
        >
          앨범에서 사진 고르기
        </button>
        {photo && (
          <button
            type="button"
            className={styles.sheetRow}
            onClick={() => void applyPhoto(removeProfileImage)}
          >
            기본 캐릭터(먹깨비)로 바꾸기
          </button>
        )}
        <Link to="/me/mukkaebi/decorate" className={styles.sheetRow}>
          먹깨비 꾸미러 가기
        </Link>
        <Button variant="gray" onClick={() => setPhotoOpen(false)}>
          취소
        </Button>
      </BottomSheet>
    </Screen>
  );
}
