import { z } from "zod";

// The editorial rubric every source that judges a piece scores it on, so a reader submission and
// a front-page story are weighed by one standard. The model only scores; the program derives the
// relevance label, the importance and whether the piece belongs on the site at all.
export const RUBRIC_INSTRUCTIONS = [
  "Score the rubric. Every dimension asks one question from its own angle: is this worth an engineer's reading time? Score each from 0 to 3 against its anchors, judging the content rather than its genre or tone.",
  "fit, how close the piece is to what these readers follow. 3: AI itself, above all first-hand AI coding developments: official or original features and changelogs of agent harnesses and AI coding tools, tools and languages built specifically for AI-written code or agent-driven development, even early or experimental ones, materially impactful model releases, and reproducible first-hand findings; also first-hand statements or actions from frontier AI labs about their strategy or capability trajectory, concrete standards or safety-gated advancement, evaluation, or availability, when they carry meaningful industry consequences, even with no changelog or immediate code action; also using AI in real engineering or company work, and how AI is changing engineers' work, teams, and organizations, including grounded arguments about how engineering practice, organization design, or ways of working must change to adopt it. Enterprise-plan and administrator-managed features of these tools are as much in focus as those for individual developers. The supplied products are 3; the supplied topics are context only. 2: other engineering they would want: software engineering and developer tooling in the readers' languages and their ecosystems, or not tied to any one language, including notable features of everyday tools; AI research outside the focus above; security incidents that reach this audience's own stack, such as a software supply-chain compromise, a flaw in an AI coding tool, model or agent runtime, or a widely deployed development environment, with concrete consequences for them; a piece outside the readers' languages that reaches them by one of the routes under 1; and industry, market, or regulatory shifts that change how software is built or bought. 1: little that bears on these readers' work: a piece that touches technology only in passing, such as a hardware or physical-access vulnerability with no route through the AI-development stack; or news specific to a programming language or its ecosystem outside the readers' languages, such as a compiler, standard-library, or tooling change, however well done or widely discussed. Such news is fit 1 unless it reaches beyond that language's users by one of three routes, and is then judged by that reach: the piece itself shows consequences across the industry; it is a severe flaw or incident in a widely deployed language or runtime, such as PHP, that can reach business systems already in production; or it has concrete consequences for tools, dependencies, or infrastructure these readers use. 0: nothing for an engineer, such as personal or gossip angles on people and companies, or science, health, politics, and culture with no engineering angle.",
  "impact, what an engineer can do with it. 3: changes what they do or decide: a release, deprecation, or policy change they must act on, a material security incident in the stack they use, a market development that changes what they build or buy, a finding that changes how they work, a frontier lab's adopted standard or availability change that they will plan around soon, or an industry-wide directive or shift that applies whatever language they write, such as an authoritative agency's advisory or a standard's deadline. 2: likely to inform a decision or a practice: a substantive feature, a credible trade-off analysis, a technique that carries over to other work, a grounded argument with a fresh insight about how AI changes engineering practice or organizations, or a frontier lab's concrete proposal that shapes what it will build, release, gate, or evaluate and so what engineers can rely on. Advice that only the people who run one particular system can act on, such as a setting for one protocol, server, or appliance, is impact 2 only when these readers commonly use or run that system in their daily development, as they do ssh and git; a system that operators rather than these developers run, such as a VPN, a mail server, or network equipment, stays impact 1 even when the advice applies today. 1: minor, narrow, or distant: a small update, an experiment useful only in its own setup, a curiosity, an argument about AI and engineering with no fresh insight, or a real consequence, AI's included, that these readers will not act on soon, such as one project's or protocol's own response to it, including the interim steps it advises its own users to take. 0: nothing to act on or take away, such as a severe vulnerability that needs physical access to hardware and has no route through their AI-development tools, dependencies, runtimes, or environments. Impact is measured for this audience, not in general, and severity, fame, and how widely a piece is discussed never raise it on their own.",
  "substance, what is new in it. 3: original and fresh: first-hand data or results, a primary announcement with concrete detail such as named capability thresholds, criteria, safeguards, dates, or availability, a worked technical account, or an argument that offers a new insight. 2: solid information or a clear explanation with some new detail. 1: thin: a short note, a rehash of known news, generic commentary, or a piece whose main content is the author's feelings about a tool or a choice. 0: nothing new, such as promotion, a teaser, a bare link, or a lab's statement of values or vision that commits to nothing concrete.",
  "evidence, how well the claims are supported, in proportion to what they claim and in the form that fits the piece: the primary release note or official documentation for a release, practical results someone measured or can reproduce for a finding, and reasoned argument that weighs trade-offs for an essay or a critique. 3: primary or first-hand and checkable: official notes, code, data, a reproducible result, the originating organization's own text when it states concrete proposals or commitments, or a careful argument that engages the counterpoints. 2: credible, with concrete specifics: named sources, examples, numbers, or a coherent argument. 1: thin: an anecdote, a single unconfirmed report, or claims that run ahead of what is shown. 0: unsupported: emotional expression standing in for evidence or reasoning, speculation, or promotional claims.",
  "Do not reject a genre. Criticism of a tool or a technology choice scores well when it brings credible evidence, demonstrated trade-offs, or consequences for engineering practice; a personal rant with few actionable or well-supported observations is substance 1 and evidence 0 or 1. An exploratory piece reaches impact 2 only with a fresh insight and credible implications for a reasonable engineering audience; a niche experiment with little use beyond itself is impact 1. A philosophical or opinion essay reaches evidence 2 only when its argument is grounded, even in tone, and tied to engineering judgment or practice. Strong feeling lowers a score only where it replaces evidence or reasoning.",
  "Score what the piece changes for AI software engineers, not who published it or how loudly it is discussed. A frontier lab's own proposal with concrete capability thresholds and safeguards, or a lab's change to how it gates, evaluates, or releases models, scores substance 3 and impact 2 or more even when nothing in it is a changelog or a code change; the same lab's generic announcement, values statement, or promotion with no concrete threshold, criterion, date, or availability is substance 0 or 1. Security is judged the same way: a direct software supply-chain compromise, a flaw in an AI coding tool, model or agent runtime, or a widely deployed development environment, with concrete consequences for these engineers, keeps fit 2 or 3 and impact 3; so does a flaw outside the readers' languages that takes the second or third route under fit 1, because these readers need to know of it at once. Severity alone is not enough: such a flaw that takes no route stays fit 1; and a hardware or physical-access vulnerability with no route through their AI-development stack is fit 1 and impact 0 however severe, famous, or hot.",
  "Scope separates pieces on one subject, and it is scored in impact, not fit. One project's or protocol's own response to a wider change, such as a protocol's plan for a new kind of attack, is impact 1 when these readers will change nothing for it soon, even when AI drives it; its fit follows its subject, so a project's response about how AI changes engineering work, such as its policy on AI-written contributions, stays fit 3. The wider change itself, such as an industry-wide advisory to migrate or a standard's deadline, or a careful reading of what it asks, is fit 2 and impact 2 or 3, even far from the readers' own code.",
];

export const RUBRIC_DIMENSIONS = ["fit", "impact", "substance", "evidence"] as const;
export type RubricDimension = (typeof RUBRIC_DIMENSIONS)[number];

const score = z.int().min(0).max(3);

// Each dimension 0 to 3 against the anchors above: fit to the readers, practical impact, new
// substance, and evidence in proportion to the claims.
export const rubricSchema = z.strictObject({
  fit: score,
  impact: score,
  substance: score,
  evidence: score,
});

export type Rubric = z.infer<typeof rubricSchema>;

export const RELEVANCE = ["core", "adjacent", "unrelated"] as const;
export type Relevance = (typeof RELEVANCE)[number];

// `fit` 3 is the readers' focus, 1 and 2 are other engineering (1 with little bearing on their
// work), 0 is nothing for them.
export function rubricRelevance(rubric: Rubric): Relevance {
  if (rubric.fit === 0) return "unrelated";
  return rubric.fit === 3 ? "core" : "adjacent";
}

// The 1-5 importance. What a reader takes away (impact plus substance) sets it; fit and evidence
// adjust it:
// - a zero on any dimension is 1, and so is a piece with little bearing on the readers' work
//   (fit 1), however strong otherwise, so it never clears a floor above 1, however hot it runs;
// - otherwise impact + substance - 1, so a niche, thin piece (impact 1, substance 1) stays at 1;
// - a first-hand development in the focus (fit 3, evidence 3) is one higher;
// - thinly supported claims (evidence 1) are at most 3.
export function rubricImportance(rubric: Rubric): number {
  if (Object.values(rubric).includes(0) || rubric.fit === 1) return 1;
  let importance = rubric.impact + rubric.substance - 1;
  if (rubric.fit === 3 && rubric.evidence === 3) importance += 1;
  if (rubric.evidence === 1) importance = Math.min(importance, 3);
  return Math.min(5, importance);
}

// Whether a piece belongs on the site at all, apart from whether it is worth an alert. It does not
// when it holds nothing for an engineer (fit 0), nothing to take away (impact 0), nothing new
// (substance 0), or when it is thin and unsupported at once (substance 1, evidence 0), as personal
// venting is.
export function rubricPublishable(rubric: Rubric): boolean {
  if (rubric.fit === 0 || rubric.impact === 0 || rubric.substance === 0) return false;
  return !(rubric.substance === 1 && rubric.evidence === 0);
}
