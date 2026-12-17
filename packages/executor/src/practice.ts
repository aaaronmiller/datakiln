/**
 * The practice model: answers composed locally from the prompt, with no model
 * service involved. It lets workflows that contain a model step be built and
 * proven without credentials. Answers are a pure function of the request.
 */

const STOP_WORDS = new Set(
  `about above after again against also although always among another because been before being below between both cannot could did does doing down during each every few from further have having here hers herself himself his how however into its itself just know like made make many more most much must myself never nor not now off once only other others ought our ours ourselves out over own really same shall she should since some such than that the their theirs them themselves then there these they thing things think this those though through thus too under until upon very want was were what when where which while who whom whose why will with within without would you your yours yourself yourselves
  answer answers question questions please provide following follow summary summarise summarize transcript video text write give list using use used include including return respond output format json markdown section sections points point key each every analysis analyse analyze research report topic topics material content`
    .split(/\s+/)
    .filter(Boolean),
);

export interface PracticeOptions {
  system?: string;
  json?: boolean;
  /** `research` writes a longer report with findings and sources. */
  mode?: 'answer' | 'research';
}

export interface PracticeResult {
  text: string;
  usage: { input_tokens: number; output_tokens: number };
}

const titleCase = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/** The longest block of the prompt is taken to be the material it talks about. */
function materialOf(prompt: string): string {
  const blocks = prompt
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  let best = prompt.trim();
  let size = 0;
  for (const block of blocks) {
    if (block.length > size) {
      best = block;
      size = block.length;
    }
  }
  return best;
}

export function keyTerms(text: string, limit = 6): { term: string; count: number }[] {
  const counts = new Map<string, { count: number; first: number }>();
  let position = 0;
  for (const raw of text.toLowerCase().match(/[a-z][a-z'-]{3,}/g) ?? []) {
    const word = raw.replace(/^['-]+|['-]+$/g, '');
    position++;
    if (word.length < 5 || STOP_WORDS.has(word)) continue;
    const entry = counts.get(word);
    if (entry) entry.count++;
    else counts.set(word, { count: 1, first: position });
  }
  return [...counts.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[1].first - b[1].first)
    .slice(0, limit)
    .map(([term, v]) => ({ term, count: v.count }));
}

function sentencesOf(text: string, limit: number): string[] {
  const flat = text.replace(/\s+/g, ' ').trim();
  const parts = flat.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g) ?? [];
  return parts
    .map((s) => s.trim())
    .filter((s) => s.length > 20)
    .slice(0, limit);
}

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}\u2026`);

function questionsFor(terms: string[]): string[] {
  const [a = 'the subject', b = 'its context', c = 'the method', d = 'the outcome'] = terms;
  return [
    `What evidence supports the main claims about ${a}?`,
    `How does ${b} change the way ${a} should be understood?`,
    `What are the practical limits of ${c} in relation to ${d}?`,
  ];
}

export function practiceAnswer(prompt: string, options: PracticeOptions = {}): PracticeResult {
  const material = materialOf(prompt);
  const terms = keyTerms(material);
  const names = terms.map((t) => t.term);
  const summary = clip(sentencesOf(material, 2).join(' ') || clip(material.replace(/\s+/g, ' '), 240) || 'No material was supplied.', 480);
  const points = terms.slice(0, 4).map((t) => `${titleCase(t.term)} is mentioned ${t.count} time${t.count === 1 ? '' : 's'} in the material.`);
  const questions = questionsFor(names);

  let text: string;
  if (options.json) {
    text = JSON.stringify({ summary, key_points: points, questions, terms: names, model: 'practice' }, null, 2);
  } else if (options.mode === 'research') {
    const subject = clip(prompt.replace(/\s+/g, ' ').trim(), 140);
    const findings = (names.length > 0 ? names : ['the subject']).slice(0, 4).map(
      (term, i) =>
        `### ${i + 1}. ${titleCase(term)}\n\nThe practice report treats **${term}** as a line of enquiry. It restates what the request says about ${term} and marks where a real research run would cite sources.`,
    );
    text = [
      `# Research report`,
      `**Request:** ${subject}`,
      `## Summary`,
      summary,
      `## Findings`,
      findings.join('\n\n'),
      `## Open questions`,
      questions.map((q, i) => `${i + 1}. ${q}`).join('\n'),
      `## Sources`,
      names
        .slice(0, 3)
        .map((term, i) => `${i + 1}. [Practice source on ${term}](https://example.org/practice/${encodeURIComponent(term)})`)
        .join('\n') || '1. [Practice source](https://example.org/practice)',
      `_Practice report: composed locally from the request, without a research service._`,
    ].join('\n\n');
  } else {
    text = [
      `## Summary`,
      summary,
      `## Key points`,
      (points.length > 0 ? points : ['The material is too short to draw points from.']).map((p) => `- ${p}`).join('\n'),
      `## Follow-up questions`,
      questions.map((q, i) => `${i + 1}. ${q}`).join('\n'),
      `_Practice answer: composed locally from the prompt, without a model service._`,
    ].join('\n\n');
  }
  return {
    text,
    usage: { input_tokens: Math.ceil((prompt.length + (options.system?.length ?? 0)) / 4), output_tokens: Math.ceil(text.length / 4) },
  };
}
