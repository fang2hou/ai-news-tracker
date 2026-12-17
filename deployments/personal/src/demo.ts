import { createEngine, digestPeriod, entryId, routeId, siteParts } from "@tracker/engine";
import type {
  Block,
  Deployment,
  Document,
  Identity,
  LocaleId,
  Outcome,
  Pulse,
  Tier,
} from "@tracker/engine";
import { manualClock } from "@tracker/engine/memory";
import {
  deliveryRow,
  entryRow,
  fakeHash,
  issueRow,
  readingRow,
  verdictRow,
} from "@tracker/engine/testing";
import type { Logger } from "@tracker/kernel";
import { pack } from "@tracker/locale";
import { memoryPlatform } from "@tracker/platform-memory";
import type { MemoryPlatform } from "@tracker/platform-memory";
import { createSite } from "@tracker/site";
import { BOARD_KEY, BOARD_PARTITION } from "@tracker/source-hn";
import type { Board } from "@tracker/source-hn";
import { rememberSubmission } from "@tracker/source-submissions";

import { ICONS, composition } from "./composition.ts";
import { OFFLINE_SECRETS } from "./offline.ts";

// A reader site with the design's own content, written straight into the memory stores: the
// hero, the watched-tools panel, every kind of timeline row, an entry with every block, the
// trend board, and deliveries in each state. Only `mise run serve` and its test use it; the
// end-to-end test runs the real pipeline instead.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// 2026-12-01 12:00 in Tokyo.
export const DEMO_NOW = Date.UTC(2026, 11, 1, 3, 0);

// Tokyo wall time on a day of December 2026 (or 30 for November 30, and so on below 1).
const tokyo = (day: number, hour: number, minute: number): number =>
  Date.UTC(2026, 11, day, hour - 9, minute);

type Text = Readonly<Record<LocaleId, string>>;
const t = (ja: string, zh: string, en: string): Text => ({ ja, "zh-CN": zh, en });

// How the attention moved, oldest first, as a share of the latest value's peak.
const SERIES = {
  rise: [0.08, 0.1, 0.14, 0.2, 0.3, 0.44, 0.58, 0.7, 0.8, 0.88, 0.95, 1],
  late: [0.1, 0.1, 0.12, 0.11, 0.13, 0.12, 0.16, 0.3, 0.52, 0.74, 0.9, 1],
  peak: [0.1, 0.2, 0.38, 0.6, 0.82, 0.96, 1, 0.94, 0.86, 0.8, 0.76, 0.74],
  fall: [0.7, 0.9, 1, 0.96, 0.86, 0.74, 0.62, 0.52, 0.44, 0.38, 0.34, 0.3],
  flat: [0.3, 0.34, 0.32, 0.36, 0.33, 0.35, 0.38, 0.36, 0.4, 0.38, 0.41, 0.4],
  fade: [0.5, 0.62, 0.6, 0.5, 0.4, 0.3, 0.22, 0.16, 0.12, 0.1, 0.08, 0.07],
} as const;

// A line of the series' shape that ends on `latest` and stays within 0 to 100.
function line(kind: keyof typeof SERIES, latest: number): number[] {
  const series = SERIES[kind];
  const last = series.at(-1) ?? 1;
  const peak = Math.max(...series);
  const scale = peak * (latest / last) <= 100 ? latest / last : (100 - latest) / (peak - last);
  return series.map((value) =>
    Math.max(0, Math.round((latest + (value - last) * scale) * 10) / 10),
  );
}

type DeliveryState = "sent" | "pending" | "skipped" | null;

interface DemoEntry {
  readonly source: "changelog" | "hn";
  readonly key: string;
  readonly origin: { readonly name: string; readonly icon: string | null };
  readonly figure: string | null;
  readonly tier: Tier | null;
  readonly listedAt: number;
  readonly publishedAt?: number;
  readonly pulse?: { readonly kind: keyof typeof SERIES; readonly latest: number };
  readonly headline: Text;
  readonly summary: Text;
  readonly reasons: readonly string[];
  readonly delivery: DeliveryState;
  readonly sentAt?: number;
  readonly blocks?: (locale: LocaleId) => Block[];
  readonly url: string;
}

const CLAUDE = { name: "Claude Code", icon: ICONS.claude };
const OPENAI = { name: "Codex", icon: ICONS.openai };
const ANTIGRAVITY = { name: "Antigravity", icon: ICONS.antigravity };
const OH_MY_PI = { name: "can1357/oh-my-pi", icon: ICONS.ohMyPi };
const ORCA = { name: "stablyai/orca", icon: ICONS.orca };
const PI = { name: "earendil-works/pi", icon: ICONS.pi };
const HN = { name: "Hacker News", icon: ICONS.hackerNews };

const HN_REASONS = {
  3: ["importance.5", "heat.h3", "push.importance"],
  2: ["importance.4", "heat.h2", "push.importance"],
  1: ["importance.3", "heat.h1", "push.borderline"],
} as const;

const heroBlocks = (locale: LocaleId): Block[] => {
  const points: Record<LocaleId, Block> = {
    ja: {
      kind: "points",
      title: "何が変わるか",
      items: [
        {
          label: "破壊的変更",
          strong: true,
          text: "フック設定の形式が変更",
          note: "従来の形式は 2.5 で廃止されます。移行コマンドで一括変換できます。",
        },
        {
          label: "追加",
          text: "サブエージェントの並列実行",
          note: "長い作業を分けて任せられます。同時に動く数は設定で上限を決められます。",
        },
        {
          label: "変更",
          text: "権限の確認がまとめて表示される",
          note: "並列実行中の確認が 1 画面に集約され、承認の手間が減ります。",
        },
        {
          label: "修正",
          text: "長いセッションでの応答遅延",
          note: "数時間続けたときに遅くなる問題が解消されました。",
        },
      ],
    },
    "zh-CN": {
      kind: "points",
      title: "有哪些变化",
      items: [
        {
          label: "破坏性变更",
          strong: true,
          text: "钩子配置格式变更",
          note: "旧格式将在 2.5 中废弃，可以用迁移命令一次性转换。",
        },
        {
          label: "新增",
          text: "子代理并行执行",
          note: "长任务可以拆开分派，并行数量可在设置中限定上限。",
        },
        {
          label: "变更",
          text: "权限确认集中显示",
          note: "并行执行时的确认汇总到一个界面，审批更省事。",
        },
        { label: "修复", text: "长会话中的响应延迟", note: "连续使用数小时后变慢的问题已解决。" },
      ],
    },
    en: {
      kind: "points",
      title: "What changes",
      items: [
        {
          label: "Breaking",
          strong: true,
          text: "The hook settings format changes",
          note: "The old format is removed in 2.5. A migration command converts it in one step.",
        },
        {
          label: "New",
          text: "Subagents run in parallel",
          note: "Long work can be split up, with a configurable limit on how many run at once.",
        },
        {
          label: "Changed",
          text: "Permission prompts are grouped",
          note: "Prompts from parallel runs share one screen, so approving takes fewer steps.",
        },
        {
          label: "Fixed",
          text: "Slow responses in long sessions",
          note: "Sessions that ran for hours no longer slow down.",
        },
      ],
    },
  };
  const discussion: Record<LocaleId, Block> = {
    ja: {
      kind: "discussion",
      summary:
        "並列化そのものは歓迎されています。一方で、同時に動かしたときの費用と、結果を確かめる負担を心配する声があります。",
      stances: [
        { label: "歓迎", text: "調査を 3 本に分けたら、待ち時間が体感で半分以下になった。" },
        { label: "懸念", text: "速くなるほど、出てきた変更を読む側が追いつかなくなる。" },
      ],
    },
    "zh-CN": {
      kind: "discussion",
      summary: "并行本身很受欢迎。另一方面，也有人担心同时运行的费用，以及核对结果的负担。",
      stances: [
        { label: "欢迎", text: "把调研拆成三路之后，等待时间感觉少了一半以上。" },
        { label: "担忧", text: "跑得越快，读改动的人越跟不上。" },
      ],
    },
    en: {
      kind: "discussion",
      summary:
        "Parallel runs are welcome. Some worry about the cost of running them at once, and about the work of checking what comes back.",
      stances: [
        {
          label: "Welcome",
          text: "Splitting research three ways cut the wait to less than half, it felt like.",
        },
        {
          label: "Concern",
          text: "The faster it gets, the harder it is for reviewers to keep up with the changes.",
        },
      ],
    },
  };
  return [points[locale], discussion[locale]];
};

const ENTRIES: readonly DemoEntry[] = [
  {
    source: "changelog",
    key: "claude-code:2.4.0",
    origin: CLAUDE,
    figure: "2.4.0",
    tier: 3,
    publishedAt: tokyo(1, 10, 42),
    listedAt: tokyo(1, 10, 43),
    headline: t(
      "サブエージェントを並列で動かせる",
      "子代理可以并行运行",
      "Subagents can run in parallel",
    ),
    summary: t(
      "ひとつの依頼を複数のサブエージェントに分け、同時に進められるようになりました。調査や大きな変更を任せたときの待ち時間が短くなります。あわせてフックの設定形式が変わり、従来の書き方は次の版で使えなくなります。",
      "一个请求可以拆给多个子代理同时推进。委托调研或大改动时，等待时间更短。同时钩子的配置格式有变，旧写法将在下一版停用。",
      "One request can now be split across several subagents working at once. Research and large changes come back sooner. The hook settings format also changes, and the old one stops working in the next version.",
    ),
    reasons: ["release.fresh", "impact.3"],
    delivery: "sent",
    sentAt: tokyo(1, 10, 44),
    blocks: heroBlocks,
    url: "https://code.claude.com/docs/en/changelog",
  },
  {
    source: "hn",
    key: "41000001",
    origin: HN,
    figure: null,
    tier: 3,
    listedAt: tokyo(1, 9, 15),
    pulse: { kind: "rise", latest: 92 },
    headline: t(
      "フロンティア AI の開発ペースについて、Anthropic CEO が具体策を公表",
      "Anthropic CEO 公布放缓前沿 AI 开发节奏的具体措施",
      "Anthropic’s CEO sets out concrete steps on the pace of frontier AI",
    ),
    summary: t(
      "評価と公開の間隔を空ける方針です。他社の対応が次の焦点になります。",
      "方针是拉开评估与发布之间的间隔。其他公司如何回应是下一个焦点。",
      "Evaluation and release will be spaced further apart. How other labs respond is the next question.",
    ),
    reasons: HN_REASONS[3],
    delivery: "sent",
    sentAt: tokyo(1, 9, 20),
    url: "https://example.com/hn/41000001",
  },
  {
    source: "changelog",
    key: "chatgpt:codex-0.52",
    origin: OPENAI,
    figure: "0.52",
    tier: 2,
    listedAt: tokyo(1, 8, 30),
    headline: t(
      "Codex CLI 0.52：サンドボックスの既定が読み取り専用に",
      "Codex CLI 0.52：沙箱默认改为只读",
      "Codex CLI 0.52: the sandbox is read-only by default",
    ),
    summary: t(
      "既存のスクリプトは権限の指定を見直してください。",
      "现有脚本需要重新检查权限设置。",
      "Existing scripts need their permissions reviewed.",
    ),
    reasons: ["release.fresh", "impact.2"],
    delivery: "pending",
    url: "https://learn.chatgpt.com/docs/changelog",
  },
  {
    source: "hn",
    key: "41000003",
    origin: HN,
    figure: null,
    tier: 1,
    listedAt: tokyo(1, 7, 5),
    pulse: { kind: "peak", latest: 71 },
    headline: t(
      "コーディングエージェントのベンチマークは何を測っているのか",
      "编程代理的基准测试到底在测什么",
      "What coding-agent benchmarks actually measure",
    ),
    summary: t(
      "評価の設計を見直すときの材料になります。",
      "可以作为重新设计评估时的参考。",
      "Useful material when you revisit how you evaluate.",
    ),
    reasons: HN_REASONS[1],
    delivery: "skipped",
    url: "https://example.com/hn/41000003",
  },
  {
    source: "changelog",
    key: "antigravity:1.9",
    origin: ANTIGRAVITY,
    figure: "1.9",
    tier: 2,
    listedAt: tokyo(0, 21, 40),
    headline: t(
      "Antigravity 1.9：ブラウザ操作を記録して再生できる",
      "Antigravity 1.9：可以录制并回放浏览器操作",
      "Antigravity 1.9: record and replay browser actions",
    ),
    summary: t(
      "E2E テストの下書きに使えます。",
      "可以用来起草端到端测试。",
      "A quick start for end-to-end tests.",
    ),
    reasons: ["release.fresh", "impact.2"],
    delivery: "sent",
    sentAt: tokyo(0, 21, 45),
    url: "https://antigravity.google/docs/changelog",
  },
  {
    source: "changelog",
    key: "can1357/oh-my-pi:3.1",
    origin: OH_MY_PI,
    figure: "3.1",
    tier: 1,
    listedAt: tokyo(0, 16, 20),
    headline: t(
      "oh-my-pi v3.1：設定ファイルの形式が変わりました",
      "oh-my-pi v3.1：配置文件格式有变",
      "oh-my-pi v3.1: the settings file format changed",
    ),
    summary: t(
      "更新前に移行コマンドを実行してください。",
      "升级前请先运行迁移命令。",
      "Run the migration command before you update.",
    ),
    reasons: ["release.fresh", "impact.1"],
    delivery: "sent",
    sentAt: tokyo(0, 16, 30),
    url: "https://github.com/can1357/oh-my-pi/releases",
  },
  {
    source: "hn",
    key: "41000005",
    origin: HN,
    figure: null,
    tier: 1,
    listedAt: tokyo(0, 11, 2),
    pulse: { kind: "fall", latest: 64 },
    headline: t(
      "AI コーディング導入後、レビューの負荷はどう変わったか",
      "引入 AI 编程后，代码评审的负担有何变化",
      "How review load changed after adopting AI coding",
    ),
    summary: t(
      "導入を進めるチームの実測値が読めます。",
      "可以看到推进落地的团队给出的实测数据。",
      "Measurements from teams rolling it out.",
    ),
    reasons: HN_REASONS[1],
    delivery: "pending",
    url: "https://example.com/hn/41000005",
  },
  {
    source: "changelog",
    key: "chatgpt:projects-file-search",
    origin: OPENAI,
    figure: null,
    tier: null,
    listedAt: tokyo(0, 9, 30),
    headline: t(
      "ChatGPT のプロジェクトでファイル検索が使えるように",
      "ChatGPT 项目支持文件搜索",
      "File search arrives in ChatGPT projects",
    ),
    summary: t(
      "プロジェクトに置いたファイルを会話の中で検索できます。",
      "可以在对话中搜索放在项目里的文件。",
      "Files kept in a project can be searched from the conversation.",
    ),
    reasons: ["release.undated", "impact.0"],
    delivery: null,
    url: "https://learn.chatgpt.com/docs/changelog",
  },
  {
    source: "hn",
    key: "41000101",
    origin: HN,
    figure: null,
    tier: 2,
    listedAt: tokyo(-1, 14, 0),
    pulse: { kind: "fade", latest: 34 },
    headline: t(
      "Rust で書き直した検索エンジンの設計記録",
      "用 Rust 重写搜索引擎的设计记录",
      "Design notes from rewriting a search engine in Rust",
    ),
    summary: t(
      "索引の分割方法が参考になります。",
      "索引的拆分方式值得参考。",
      "The way the index is split is worth a look.",
    ),
    reasons: HN_REASONS[2],
    delivery: "sent",
    sentAt: tokyo(-1, 14, 10),
    url: "https://example.com/hn/41000101",
  },
  {
    source: "hn",
    key: "41000102",
    origin: HN,
    figure: null,
    tier: 1,
    listedAt: tokyo(-1, 10, 0),
    pulse: { kind: "fall", latest: 47 },
    headline: t(
      "LLM の評価データが漏れる経路を調べた",
      "调查 LLM 评估数据的泄漏途径",
      "Tracing how LLM evaluation data leaks",
    ),
    summary: t(
      "学習データの由来を確かめる手順がまとまっています。",
      "整理了核实训练数据来源的步骤。",
      "A checklist for tracing where training data came from.",
    ),
    reasons: HN_REASONS[1],
    delivery: "skipped",
    url: "https://example.com/hn/41000102",
  },
];

// Older releases, so the timeline has a second page.
const OLDER_FEATURES: readonly Text[] = [
  t(
    "ワークツリーごとにターミナルを分けられる",
    "每个工作树可以使用独立终端",
    "A terminal per worktree",
  ),
  t("拡張機能の読み込みが速くなった", "扩展加载更快了", "Extensions load faster"),
  t(
    "設定画面から既定のモデルを選べる",
    "可以在设置中选择默认模型",
    "Pick the default model in settings",
  ),
  t(
    "差分の表示で空白の変更を隠せる",
    "差异视图可以隐藏空白变更",
    "Hide whitespace changes in diffs",
  ),
  t("長い出力を折りたたんで表示する", "长输出会折叠显示", "Long output is folded"),
  t(
    "キーボードだけでパネルを移動できる",
    "只用键盘就能切换面板",
    "Move between panels from the keyboard",
  ),
];

function olderEntries(): DemoEntry[] {
  const older: DemoEntry[] = [];
  for (let index = 0; index < 18; index += 1) {
    const orca = index % 2 === 0;
    const version = orca ? `1.${String(40 - index)}` : `0.${String(30 - index)}`;
    const feature = OLDER_FEATURES[index % OLDER_FEATURES.length] ?? t("", "", "");
    const name = orca ? "Orca" : "pi";
    older.push({
      source: "changelog",
      key: `${orca ? ORCA.name : PI.name}:${version}`,
      origin: orca ? ORCA : PI,
      figure: version,
      tier: index % 3 === 0 ? 2 : 1,
      listedAt: tokyo(-2 - Math.floor(index / 4), 20 - (index % 4) * 3, 10),
      headline: t(
        `${name} ${version}：${feature.ja}`,
        `${name} ${version}：${feature["zh-CN"]}`,
        `${name} ${version}: ${feature.en}`,
      ),
      summary: t(
        "日々の操作が少し楽になります。",
        "日常操作会更顺手一些。",
        "Everyday work gets a little smoother.",
      ),
      reasons: ["release.fresh", "impact.1"],
      delivery: "sent",
      sentAt: tokyo(-2 - Math.floor(index / 4), 20 - (index % 4) * 3, 20),
      url: `https://github.com/${orca ? ORCA.name : PI.name}/releases`,
    });
  }
  return older;
}

interface BoardStory {
  readonly id: number;
  readonly title: Text;
  readonly points: number;
  readonly comments: number;
  readonly heat: number;
  readonly kind: keyof typeof SERIES;
  readonly relevance: "core" | "adjacent" | "unrelated" | null;
  readonly published: boolean;
}

const BOARD: readonly BoardStory[] = [
  {
    id: 41000001,
    title: ENTRIES[1]?.headline ?? t("", "", ""),
    points: 893,
    comments: 441,
    heat: 92,
    kind: "rise",
    relevance: "core",
    published: true,
  },
  {
    id: 41000002,
    title: t(
      "USB 経由でファームウェアを書き換える新しい攻撃手法",
      "通过 USB 改写固件的新型攻击手法",
      "A new attack that rewrites firmware over USB",
    ),
    points: 681,
    comments: 337,
    heat: 88,
    kind: "late",
    relevance: "unrelated",
    published: false,
  },
  {
    id: 41000003,
    title: ENTRIES[3]?.headline ?? t("", "", ""),
    points: 523,
    comments: 230,
    heat: 71,
    kind: "peak",
    relevance: "core",
    published: true,
  },
  {
    id: 41000004,
    title: t(
      "Rust 製の新しいターミナルエミュレータ",
      "Rust 编写的新终端模拟器",
      "A new terminal emulator written in Rust",
    ),
    points: 477,
    comments: 187,
    heat: 58,
    kind: "flat",
    relevance: "adjacent",
    published: false,
  },
  {
    id: 41000005,
    title: ENTRIES[6]?.headline ?? t("", "", ""),
    points: 446,
    comments: 299,
    heat: 64,
    kind: "fall",
    relevance: "core",
    published: true,
  },
  {
    id: 41000006,
    title: t(
      "大規模モノレポでのビルドキャッシュ設計",
      "大型单体仓库的构建缓存设计",
      "Designing a build cache for a large monorepo",
    ),
    points: 313,
    comments: 55,
    heat: 41,
    kind: "flat",
    relevance: "adjacent",
    published: false,
  },
  {
    id: 41000007,
    title: t(
      "小さな言語モデルを手元で動かすための実践ガイド",
      "在本地运行小型语言模型的实践指南",
      "A practical guide to running small language models locally",
    ),
    points: 278,
    comments: 125,
    heat: 66,
    kind: "late",
    relevance: "core",
    published: true,
  },
  {
    id: 41000008,
    title: t(
      "ある開発者が 10 年続けた個人ブログを振り返る",
      "一位开发者回顾坚持十年的个人博客",
      "A developer looks back on ten years of a personal blog",
    ),
    points: 240,
    comments: 98,
    heat: 22,
    kind: "fade",
    relevance: "unrelated",
    published: false,
  },
];

const QUIET_BOARD: readonly Text[] = [
  t(
    "端末がテキストを描画する仕組みの図解",
    "图解终端如何渲染文本",
    "A visual guide to how terminals render text",
  ),
  t(
    "1 ファイルで書いた小さな静的サイト生成器",
    "单文件实现的小型静态站点生成器",
    "A tiny static site generator in one file",
  ),
  t(
    "フロッピーディスクの書き込み禁止ノッチの歴史",
    "软盘写保护缺口的历史",
    "The history of the floppy disk write-protect notch",
  ),
  t(
    "データベース移行を 2 段階で進める理由",
    "数据库迁移为什么分两步进行",
    "Why our database migrations run in two phases",
  ),
  t(
    "趣味でガベージコレクタを書いたメモ",
    "出于兴趣编写垃圾回收器的笔记",
    "Notes on writing a garbage collector for fun",
  ),
  t(
    "ウェブで数式を組版する方法、再訪",
    "再谈网页上的数学排版",
    "Typesetting mathematics on the web, revisited",
  ),
];

function board(locale: LocaleId): Board {
  const stories: Board["stories"][number][] = BOARD.map((story, index) => ({
    id: story.id,
    title: story.title[locale],
    url: `https://example.com/hn/${String(story.id)}`,
    discussionUrl: `https://news.ycombinator.com/item?id=${String(story.id)}`,
    points: story.points,
    comments: story.comments,
    heat: story.heat,
    level: story.heat >= 85 ? "H3" : story.heat >= 65 ? "H2" : story.heat >= 55 ? "H1" : null,
    line: line(story.kind, story.heat),
    rank: index + 1,
    relevance: story.relevance,
    published: story.published,
  }));
  for (let index = stories.length; index < 30; index += 1) {
    const title = QUIET_BOARD[index % QUIET_BOARD.length] ?? t("", "", "");
    const id = 41000200 + index;
    const heat = Math.max(5, 30 - index);
    stories.push({
      id,
      title: title[locale],
      url: `https://example.com/hn/${String(id)}`,
      discussionUrl: `https://news.ycombinator.com/item?id=${String(id)}`,
      points: 220 - index * 5,
      comments: 80 - index * 2,
      heat,
      level: null,
      line: line("flat", heat),
      rank: index + 1,
      relevance: index % 4 === 0 ? "unrelated" : "adjacent",
      published: false,
    });
  }
  const left = [ENTRIES[8], ENTRIES[9]].flatMap((entry, index) =>
    entry === undefined
      ? []
      : [
          {
            id: Number(entry.key),
            title: entry.headline[locale],
            url: entry.url,
            discussionUrl: `https://news.ycombinator.com/item?id=${entry.key}`,
            points: index === 0 ? 1204 : 688,
            comments: index === 0 ? 512 : 241,
            heat: entry.pulse?.latest ?? 0,
            level: null,
            line: line(entry.pulse?.kind ?? "fade", entry.pulse?.latest ?? 0),
            proposedAt: entry.listedAt - 10 * MINUTE,
            // 21:10 the day before and 06:40 that day in Tokyo, as drawn.
            leftAt: index === 0 ? Date.UTC(2026, 10, 30, 12, 10) : Date.UTC(2026, 10, 30, 21, 40),
          },
        ],
  );
  return { at: DEMO_NOW - 3 * MINUTE, stories, left };
}

function document(entry: DemoEntry, locale: LocaleId): Document {
  return {
    headline: entry.headline[locale],
    summary: entry.summary[locale],
    blocks: entry.blocks?.(locale) ?? [
      { kind: "points", items: [{ text: entry.summary[locale] }] },
    ],
    links: {
      source: entry.url,
      ...(entry.source === "hn"
        ? { discussion: `https://news.ycombinator.com/item?id=${entry.key}` }
        : {}),
    },
  };
}

async function write(
  platform: MemoryPlatform,
  deployment: Deployment,
  entry: DemoEntry,
  locale: LocaleId,
): Promise<void> {
  const id = await entryId(entry.source, entry.key);
  const readingId = fakeHash(`demo-reading:${id}`);
  const outcome: Outcome = entry.tier === null ? "timeline" : "notify";
  const pulse: Pulse | null =
    entry.pulse === undefined
      ? null
      : { values: line(entry.pulse.kind, entry.pulse.latest), at: entry.listedAt };
  await platform.store.insertEntry(
    entryRow({
      id,
      source: entry.source,
      key: entry.key,
      url: entry.url,
      title: entry.headline[locale],
      publishedAt: entry.publishedAt ?? entry.listedAt - 20 * MINUTE,
      origin: entry.origin,
      figure: entry.figure,
      status: "listed",
      outcome,
      tier: entry.tier,
      readRevision: 1,
      readingId,
      listedAt: entry.listedAt,
      firstSeenAt: entry.listedAt - 30 * MINUTE,
      updatedAt: entry.listedAt,
    }),
  );
  if (pulse !== null) await platform.store.setEntryPulse(id, pulse);
  await platform.store.putReading(
    readingRow({
      id: readingId,
      entryId: id,
      document: document(entry, locale),
      createdAt: entry.listedAt,
    }),
  );
  const source = deployment.sources.find((one) => one.id === entry.source);
  await platform.store.appendVerdict(
    verdictRow({
      entryId: id,
      readingId,
      rule: source?.rule ?? { id: entry.source, version: "demo" },
      inputs: {},
      outcome,
      tier: entry.tier,
      reasons: entry.reasons,
      createdAt: entry.listedAt,
    }),
  );
  if (entry.delivery === null || entry.tier === null) return;
  const route = deployment.routes.find((one) => one.from === entry.source);
  if (route === undefined) return;
  const at = entry.sentAt ?? entry.listedAt;
  await platform.store.insertDelivery(
    deliveryRow({
      entryId: id,
      output: route.to,
      route: routeId(route),
      tier: entry.tier,
      state: entry.delivery,
      skippedReason: entry.delivery === "skipped" ? "below_tier" : null,
      attempts: entry.delivery === "sent" ? 1 : 0,
      expiresAt: entry.listedAt + route.expiresAfterHours * HOUR,
      dryRun: false,
      providerMessageId: entry.delivery === "sent" ? "demo" : null,
      createdAt: entry.listedAt,
      updatedAt: at,
    }),
  );
}

// The design's three submissions (07 投稿): one declined on its rubric, one not judged yet, one
// published.
interface DemoSubmission {
  readonly url: string;
  readonly name: string;
  readonly ago: number;
  readonly state: "declined" | "pending" | "published";
  readonly headline?: Text;
  readonly scores?: readonly [number, number, number, number];
  readonly why?: Readonly<Record<LocaleId, readonly [string, string, string, string]>>;
}

const SUBMISSIONS: readonly DemoSubmission[] = [
  {
    url: "https://diary.example.com/new-keyboard",
    name: "高橋",
    ago: 10 * MINUTE,
    state: "declined",
    headline: t("新しいキーボードを買った話", "买了一把新键盘", "I bought a new keyboard"),
    scores: [1, 0, 1, 2],
    why: {
      ja: [
        "AI 開発の話題ではありません",
        "仕事の進め方は変わりません",
        "個人の感想が中心です",
        "実体験にもとづいています",
      ],
      "zh-CN": ["不是 AI 开发的话题", "不会改变工作方式", "以个人感想为主", "基于亲身经历"],
      en: [
        "Not about AI development",
        "Changes nothing about how we work",
        "Mostly personal impressions",
        "Based on first-hand experience",
      ],
    },
  },
  {
    url: "https://notes.example.com/long-running-agents",
    name: "佐藤",
    ago: HOUR,
    state: "pending",
  },
  {
    url: "https://blog.example.com/small-model-review",
    name: "鈴木",
    ago: 25 * HOUR,
    state: "published",
    headline: t(
      "小さなモデルでコードレビューを自動化した記録",
      "用小模型自动化代码审查的记录",
      "Automating code review with a small model",
    ),
    scores: [3, 2, 3, 3],
    why: {
      ja: [
        "AI でのレビュー自動化の実例です",
        "レビュー体制の参考になります",
        "測定した数字があります",
        "再現できる手順があります",
      ],
      "zh-CN": ["AI 自动审查的实际案例", "可供团队审查流程参考", "有实测数据", "步骤可以复现"],
      en: [
        "A real case of AI-automated review",
        "Useful for how teams review",
        "Backed by measured numbers",
        "Steps can be reproduced",
      ],
    },
  },
];

async function writeSubmission(
  platform: MemoryPlatform,
  deployment: Deployment,
  item: DemoSubmission,
  locale: LocaleId,
): Promise<void> {
  const id = await entryId("submissions", item.url);
  const readingId = fakeHash(`demo-reading:${id}`);
  const at = DEMO_NOW - item.ago;
  const published = item.state === "published";
  const read = item.state !== "pending";
  await platform.store.insertEntry(
    entryRow({
      id,
      source: "submissions",
      key: item.url,
      url: item.url,
      title: item.url,
      facts: { note: null, submitter: { id: item.name, name: item.name } },
      origin: { name: new URL(item.url).hostname, icon: null },
      status: published ? "listed" : read ? "discarded" : "queued",
      outcome: published ? "notify" : read ? "discard" : null,
      tier: published ? 3 : null,
      readRevision: read ? 1 : 0,
      readingId: read ? readingId : null,
      listedAt: published ? at + 20 * MINUTE : null,
      firstSeenAt: at,
      updatedAt: at + 20 * MINUTE,
    }),
  );
  await rememberSubmission(platform.state("submissions"), { key: item.url, at, entryId: id }, 50);
  const { headline, scores, why } = item;
  if (!read || headline === undefined || scores === undefined || why === undefined) return;
  const reasons = why[locale];
  await platform.store.putReading(
    readingRow({
      id: readingId,
      entryId: id,
      document: {
        headline: headline[locale],
        summary: headline[locale],
        blocks: [{ kind: "points", items: [{ text: headline[locale] }] }],
        links: { source: item.url },
        attribution: item.name,
      },
      judgment: {
        fit: { score: scores[0], why: reasons[0] },
        impact: { score: scores[1], why: reasons[1] },
        substance: { score: scores[2], why: reasons[2] },
        evidence: { score: scores[3], why: reasons[3] },
      },
      createdAt: at + 20 * MINUTE,
    }),
  );
  const source = deployment.sources.find((one) => one.id === "submissions");
  await platform.store.appendVerdict(
    verdictRow({
      entryId: id,
      readingId,
      rule: source?.rule ?? { id: "submissions.gate", version: "demo" },
      inputs: {},
      outcome: published ? "notify" : "discard",
      tier: published ? 3 : null,
      reasons: published ? ["importance.5", "gate.passed"] : ["importance.1", "gate.below_floor"],
      createdAt: at + 20 * MINUTE,
    }),
  );
}

// The morning brief of December 1, over the entries listed in its window.
const BRIEF = {
  headline: t(
    "oh-my-pi v3.1 で設定ファイルの形式が変更",
    "oh-my-pi v3.1 改了配置文件格式",
    "oh-my-pi v3.1 changes its settings file format",
  ),
  sections: [
    {
      heading: t("ツールの更新", "工具更新", "Tool updates"),
      text: t(
        "oh-my-pi v3.1 は設定ファイルの形式が変わり、古い設定は変換してから更新する必要があります。Antigravity 1.9 ではブラウザ操作を記録して再生でき、同じ手順の確認を何度も繰り返す作業が楽になります。",
        "oh-my-pi v3.1 换了配置文件格式，旧配置要先转换再升级。Antigravity 1.9 可以录制浏览器操作并回放，反复验证同一段流程省事不少。",
        "oh-my-pi v3.1 changes its settings file format, so an old file has to be converted before the upgrade. Antigravity 1.9 records browser actions and replays them, which takes the toil out of checking the same flow again and again.",
      ),
      entries: [
        ["changelog", "can1357/oh-my-pi:3.1"],
        ["changelog", "antigravity:1.9"],
      ],
    },
    {
      heading: t("ChatGPT のプロジェクト", "ChatGPT 项目", "ChatGPT projects"),
      text: t(
        "ChatGPT のプロジェクトでファイル検索が使えるようになり、プロジェクトにアップロードしたファイルの中を直接探せます。",
        "ChatGPT 的项目现在支持文件搜索，项目里上传的文件可以直接检索。",
        "ChatGPT projects now support file search, so the files uploaded to a project can be searched directly.",
      ),
      entries: [["changelog", "chatgpt:projects-file-search"]],
    },
    {
      heading: t("ベンチマークとレビュー", "评测与评审", "Benchmarks and review"),
      text: t(
        "コーディングエージェントのベンチマークが何を測っているのかを問う記事と、AI コーディング導入後にレビューの負荷がどう変わったかをめぐる議論がありました。どちらも、生成が速くなっても確認の手間は減っていないという点に行き着きます。",
        "一篇文章追问编程代理的基准测试到底在测什么，另一场讨论记录了团队引入 AI 编程后代码评审负担的变化。两者落在同一点上：代码生成得更快了，检查的成本却没有跟着降下来。",
        "One piece asks what coding-agent benchmarks actually measure, and a discussion traces how review load changed after teams adopted AI coding. Both land on the same point: faster generation has not made checking the work any cheaper.",
      ),
      entries: [
        ["hn", "41000003"],
        ["hn", "41000005"],
      ],
    },
  ],
} as const;

async function writeBrief(
  platform: MemoryPlatform,
  deployment: Deployment,
  locale: LocaleId,
): Promise<void> {
  const daily = deployment.digests?.find((digest) => digest.id === "daily");
  if (daily === undefined) return;
  const period = digestPeriod(daily.schedule, deployment.timeZone, "2026-12-01");
  const sections = [];
  for (const section of BRIEF.sections) {
    const refs = [];
    for (const [source, key] of section.entries) {
      const entry = ENTRIES.find((one) => one.source === source && one.key === key);
      if (entry === undefined) throw new Error(`No demo entry ${source} ${key}`);
      refs.push({ entry: await entryId(source, key), label: entry.headline[locale] });
    }
    sections.push({
      heading: section.heading[locale],
      paragraphs: [{ text: section.text[locale], refs }],
    });
  }
  await platform.store.insertIssue(
    issueRow({
      digest: daily.id,
      period: period.key,
      windowStart: period.windowStart,
      windowEnd: period.windowEnd,
      publishAt: period.publishAt,
      staleAt: period.staleAt,
      state: "written",
      attempts: 1,
      wakeAt: null,
      body: { headline: BRIEF.headline[locale], lede: null, sections },
      itemCount: 5,
      model: "demo",
      writtenAt: period.writeAt,
      sendState: "sent",
      sendAttempts: 1,
      createdAt: period.writeAt,
      updatedAt: period.publishAt,
    }),
  );
}

export interface DemoRun {
  readonly deployment: Deployment;
  readonly platform: MemoryPlatform;
  readonly site: (request: Request) => Promise<Response>;
}

/**
 * The personal composition in `locale`, its stores filled with the design's content. With
 * `identity`, the platform identifies every request as that reader, as a platform that knows
 * who is asking would.
 */
export async function demoRun(
  locale: LocaleId,
  log?: Logger,
  identity: Identity | null = null,
): Promise<DemoRun> {
  const clock = manualClock(DEMO_NOW);
  const deployment: Deployment = { ...composition(), locale: pack(locale) };
  const platform = memoryPlatform({
    clock,
    secrets: OFFLINE_SECRETS,
    ...(identity === null ? {} : { identify: () => Promise.resolve(identity) }),
  });
  const engine = createEngine(deployment, platform, log === undefined ? {} : { log });
  for (const entry of [...ENTRIES, ...olderEntries()]) {
    await write(platform, deployment, entry, locale);
  }
  for (const item of SUBMISSIONS) await writeSubmission(platform, deployment, item, locale);
  await writeBrief(platform, deployment, locale);
  await platform.state("hn").put(BOARD_PARTITION, BOARD_KEY, board(locale));
  const latest: readonly [string, string, string, number][] = [
    ["claude-code", "2.4.0", "claude-code:2.4.0", DEMO_NOW - 2 * HOUR],
    ["chatgpt", "0.52", "chatgpt:codex-0.52", tokyo(1, 8, 30)],
    ["antigravity", "1.9", "antigravity:1.9", tokyo(0, 21, 40)],
    ["can1357/oh-my-pi", "3.1", "can1357/oh-my-pi:3.1", tokyo(0, 16, 20)],
    ["earendil-works/pi", "0.29", "earendil-works/pi:0.29", tokyo(-2, 17, 10)],
  ];
  const changelog = platform.state("changelog");
  for (const [watch, figure, key, seenAt] of latest) {
    await changelog.put("latest", watch, { figure, key, publishedAt: seenAt, seenAt });
  }
  // Orca's newest version has no reading yet, so its row opens the version before it.
  const orcaSeenAt = tokyo(-2, 20, 10);
  await changelog.put("latest", "stablyai/orca", {
    figure: "1.41",
    key: "stablyai/orca:1.41",
    publishedAt: orcaSeenAt,
    seenAt: orcaSeenAt,
    earlier: [
      { figure: "1.40", key: "stablyai/orca:1.40", publishedAt: orcaSeenAt, seenAt: orcaSeenAt },
    ],
  });
  const site = createSite(siteParts(deployment, platform, engine, log));
  return { deployment, platform, site };
}
