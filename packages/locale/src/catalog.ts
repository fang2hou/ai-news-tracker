import type { LocaleId } from "@tracker/engine";

import { cardEn } from "./card/en.ts";
import { cardJa } from "./card/ja.ts";
import type { CardMessages } from "./card/messages.ts";
import { cardZhCN } from "./card/zh-CN.ts";
import { siteEn } from "./site/en.ts";
import { siteJa } from "./site/ja.ts";
import type { SiteMessages } from "./site/messages.ts";
import { siteZhCN } from "./site/zh-CN.ts";
import { writingEn } from "./writing/en.ts";
import { writingJa } from "./writing/ja.ts";
import type { WritingMessages } from "./writing/messages.ts";
import { writingZhCN } from "./writing/zh-CN.ts";

export type Messages = SiteMessages & CardMessages & WritingMessages;
export type MessageKey = keyof Messages;

export const catalogs = {
  "zh-CN": { ...siteZhCN, ...cardZhCN, ...writingZhCN },
  ja: { ...siteJa, ...cardJa, ...writingJa },
  en: { ...siteEn, ...cardEn, ...writingEn },
} satisfies Record<LocaleId, Messages>;
