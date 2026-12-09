import { z } from 'zod';
import { env } from '../../config/env';
import { readObjectHead } from '../../lib/storage';
import { UPLOAD_MAX_BYTES, UPLOAD_PURPOSES } from '../upload/upload-purpose';

// 현장 인증 음식 사진 확인 (Gemini, 2026-12-09). 사진에 음식이나 식사 장면이 보이는지만 본다.
// 가게 메뉴 데이터가 없어서 "이 가게 메뉴인지"는 판단하지 않는다.
// 키가 없거나 Gemini가 잠깐 안 될 때는 막지 않는다(위치 확인 + 대기 시간 + EXIF로 이미 거른다) — 답이 "음식 아님"일 때만 막는다.
// https://ai.google.dev/gemini-api/docs/image-understanding

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

const PROMPT = [
  '너는 맛집 방문 인증 앱의 사진 검수 도우미다. 사진 한 장을 보고 음식 인증 사진인지 판단한다.',
  'isFood = true: 음식·음료·디저트가 보이는 사진, 식탁 위 식사 장면, 먹는 중이거나 다 먹은 그릇·접시가 보이는 사진.',
  'isFood = false: 음식이 전혀 없는 사진 — 사람·셀카만, 풍경·건물·간판만, 메뉴판·영수증·화면 캡처, 물건, 동물, 빈 책상, 까만 화면 등.',
  '애매하면(음식이 작게라도 분명히 보이면) true로 한다. reason에는 판단 근거를 한국어 한 문장으로 쓴다.',
].join('\n');

const SCHEMA = {
  type: 'OBJECT',
  properties: { isFood: { type: 'BOOLEAN' }, reason: { type: 'STRING' } },
  required: ['isFood', 'reason'],
};

const answerSchema = z.object({ isFood: z.boolean(), reason: z.string() });

const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;

/** FOOD 음식 사진 / NOT_FOOD 음식 아님 / SKIPPED 확인하지 못함(키 없음·호출 실패) */
export type FoodPhotoVerdict = 'FOOD' | 'NOT_FOOD' | 'SKIPPED';

type GenerateResponse = { candidates?: { content?: { parts?: { text?: string }[] } }[] };

/** 현장 사진(SITE_PHOTO key)에 음식이 보이는지. 테스트에서는 fetch와 storage를 바꿔 끼운다 */
export async function checkFoodPhoto(key: string): Promise<FoodPhotoVerdict> {
  if (!env.GEMINI_API_KEY) return 'SKIPPED';
  const ext = key.split('.').pop() as keyof typeof MIME;
  const mime = MIME[ext];
  if (!mime) return 'SKIPPED';
  try {
    const image = await readObjectHead(key, UPLOAD_MAX_BYTES, UPLOAD_PURPOSES.SITE_PHOTO.bucket);
    if (!image || image.length === 0) return 'SKIPPED';
    const res = await fetch(`${ENDPOINT}/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { inline_data: { mime_type: mime, data: image.toString('base64') } },
              { text: PROMPT },
            ],
          },
        ],
        generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.error(`Gemini 음식 사진 확인 실패: ${res.status}`);
      return 'SKIPPED';
    }
    const body = (await res.json()) as GenerateResponse;
    const text = body.candidates?.[0]?.content?.parts?.[0]?.text;
    const answer = answerSchema.safeParse(text ? JSON.parse(text) : null);
    if (!answer.success) {
      console.error('Gemini 음식 사진 확인 응답을 읽지 못했어요');
      return 'SKIPPED';
    }
    if (!answer.data.isFood) console.info(`음식 아님 ${key}: ${answer.data.reason}`);
    return answer.data.isFood ? 'FOOD' : 'NOT_FOOD';
  } catch (err) {
    console.error('Gemini 음식 사진 확인 호출 실패', err);
    return 'SKIPPED';
  }
}
