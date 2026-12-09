import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { type BusinessDay, submitRestaurantRequest } from '../../api/restaurants';
import { IMAGE_ACCEPT, uploadImage } from '../../api/uploads';
import { AppHeader } from '../../components/AppHeader';
import { Button } from '../../components/Button';
import { ChoiceGroup } from '../../components/ChoiceGroup';
import { Screen } from '../../components/Screen';
import { EmptyState } from '../../components/StateViews';
import { TextField } from '../../components/TextField';
import { useToast } from '../../components/Toast';
import { errorMessage } from '../../lib/api';
import { FOOD_CATEGORIES } from '../../lib/foodCategories';
import {
  REQUEST_DAYS as DAYS,
  type RestaurantRequestState,
  toBusinessHours,
} from '../../lib/restaurantRequest';
import styles from './RestaurantRequest.module.css';

/**
 * 가게 정보 제보 /restaurants/request (REST-03). 공공데이터로 가져오지 못한 가게를 알려 주면
 * 운영자가 확인해서 맞으면 먹장깨기에 등록하고 +50P를 준다
 */
export function RestaurantRequestPage() {
  const from = useLocation().state as RestaurantRequestState | null;
  if (!from) {
    return (
      <Screen>
        <AppHeader title="가게 정보 알려주기" />
        <EmptyState
          title="지도에서 가게를 눌러 주세요"
          description="지도에서 '먹장깨기에 없어요'로 뜨는 가게를 누르면 정보를 알려 줄 수 있어요."
        />
      </Screen>
    );
  }
  return <RequestForm from={from} />;
}

function RequestForm({ from }: { from: RestaurantRequestState }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [name, setName] = useState(from.name);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [address, setAddress] = useState('');
  const [open, setOpen] = useState('');
  const [close, setClose] = useState('');
  const [closedDays, setClosedDays] = useState<BusinessDay[]>([]);
  const [menu, setMenu] = useState('');
  const [memo, setMemo] = useState('');
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  const pick = (files: FileList | null) => {
    const file = files?.[0];
    if (file) setPhoto({ file, url: URL.createObjectURL(file) });
  };
  const toggleDay = (day: BusinessDay) =>
    setClosedDays((days) => (days.includes(day) ? days.filter((d) => d !== day) : [...days, day]));

  const ready = name.trim() !== '' && categoryId !== null && address.trim() !== '';
  const send = async () => {
    if (!ready || categoryId === null) return;
    setSending(true);
    try {
      const photoKey = photo ? await uploadImage(photo.file, 'STORE_REQUEST') : undefined;
      const { message } = await submitRestaurantRequest({
        kakaoPlaceId: from.kakaoPlaceId ?? undefined,
        name: name.trim(),
        categoryId,
        roadAddress: address.trim(),
        businessHours: toBusinessHours(open, close, closedDays),
        menu: menu.trim() || undefined,
        memo: memo.trim() || undefined,
        photoKey,
        lat: from.lat,
        lng: from.lng,
      });
      toast({ message, check: true });
      navigate(-1);
    } catch (err) {
      toast(errorMessage(err));
      setSending(false);
    }
  };

  return (
    <Screen
      footer={
        <Button onClick={send} disabled={!ready || sending}>
          {sending ? '보내는 중…' : '제보하기'}
        </Button>
      }
    >
      <AppHeader title="가게 정보 알려주기" />
      <div className={styles.content}>
        <div>
          <h2 className={styles.title}>먹장깨기에 아직 없는 가게예요</h2>
          <p className={styles.sub}>
            가게 정보를 알려 주시면 운영자가 확인하고 등록해요. 등록되면 알림과 함께 50P를 드려요.
          </p>
        </div>

        <TextField label="가게 이름" value={name} onChange={setName} maxLength={100} />
        <ChoiceGroup
          label="음식 종류"
          options={FOOD_CATEGORIES.map((c) => ({ value: c.categoryId, label: c.name }))}
          value={categoryId}
          onChange={setCategoryId}
          columns={3}
          height={44}
          size="sm"
        />
        <TextField
          label="도로명 주소"
          value={address}
          onChange={setAddress}
          maxLength={255}
          placeholder="예) 서울 동작구 흑석로 84"
        />

        <fieldset className={styles.group}>
          <legend className={styles.legend}>영업시간 (선택)</legend>
          <div className={styles.times}>
            <input
              type="time"
              aria-label="여는 시각"
              value={open}
              onChange={(e) => setOpen(e.target.value)}
            />
            <span aria-hidden="true">~</span>
            <input
              type="time"
              aria-label="닫는 시각"
              value={close}
              onChange={(e) => setClose(e.target.value)}
            />
          </div>
          <div className={styles.days} role="group" aria-label="쉬는 요일">
            {DAYS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                aria-pressed={closedDays.includes(value)}
                onClick={() => toggleDay(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <p className={styles.hint}>쉬는 요일을 눌러 주세요</p>
        </fieldset>

        <TextField
          label="대표 메뉴 (선택)"
          value={menu}
          onChange={setMenu}
          maxLength={100}
          placeholder="예) 김치찌개"
        />
        <TextField
          label="한 줄 메모 (선택)"
          value={memo}
          onChange={setMemo}
          maxLength={200}
          placeholder="예) 지난달 새로 열었어요"
        />

        <section className={styles.group} aria-label="가게 사진">
          <p className={styles.legend}>가게 사진 (선택) · 간판이 보이면 확인이 빨라요</p>
          {photo ? (
            <div className={styles.photo}>
              <img src={photo.url} alt="고른 가게 사진" />
              <button type="button" onClick={() => setPhoto(null)}>
                사진 빼기
              </button>
            </div>
          ) : (
            <div className={styles.photoButtons}>
              <label>
                카메라로 찍기
                <input
                  type="file"
                  accept={IMAGE_ACCEPT}
                  capture="environment"
                  hidden
                  aria-label="가게 사진 찍기"
                  onChange={(e) => pick(e.target.files)}
                />
              </label>
              <label>
                갤러리에서 고르기
                <input
                  type="file"
                  accept={IMAGE_ACCEPT}
                  hidden
                  aria-label="가게 사진 고르기"
                  onChange={(e) => pick(e.target.files)}
                />
              </label>
            </div>
          )}
        </section>
      </div>
    </Screen>
  );
}
