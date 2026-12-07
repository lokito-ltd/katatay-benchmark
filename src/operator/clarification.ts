export const fallback = 'Use your best judgment and proceed.';
const marker = /(?:\(|\[)(?:my |our )?recommend(?:ed|ation)(?:\)|\])|(?:\s+[—–-]\s*|\s+←\s*)(?:my |our )?recommend(?:ed|ation)\b/i;
const label = (text: string) => text.replace(marker, '').replace(/\*\*|__|`/g, '').replace(/[.!?]+$/, '').trim();
const ordinal = ['first', 'second', 'third', 'fourth', 'fifth'];
const cardinal = ['one', 'two', 'three', 'four', 'five'];

function explicitChoice(value: unknown, options: string[]) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = label(value);
  const exact = options.find(option => label(option).toLowerCase() === text.toLowerCase());
  if (exact) return exact;
  const position = /^(?:the\s+)?(?:option\s+)?(\w+)(?:\s+option)?(?:[.):]|\s|$)/i.exec(text)?.[1].toLowerCase();
  if (position) {
    let index = Math.max(ordinal.indexOf(position), cardinal.indexOf(position));
    if (/^\d+$/.test(position)) index = Number(position) - 1;
    if (/^[a-z]$/.test(position) && /^(?:option\s+)?[a-z](?:[).:]|$)/i.test(text)) index = position.charCodeAt(0) - 97;
    if (options[index]) return options[index];
  }
  const names = options.filter(option => text.toLowerCase().startsWith(label(option).toLowerCase()));
  return names.sort((a,b) => b.length - a.length)[0] ?? text;
}

function recommendation(context: string, options: string[]) {
  const match = /(?:\b(?:I|we)(?:['’]d| would)?\s+recommend\s+|\b(?:my|our) recommendation\s*(?:is|:)\s*|\brecommendation:\s*)([^\n!?]+?)(?:\s+because\b|[.!?](?:\s|$)|\n|$)/i.exec(context);
  return explicitChoice(match?.[1], options);
}

export function decide(question: string, options: string[], recommended: string | null) {
  const choice = recommended ?? options.find(option => marker.test(option)) ?? null;
  return { question, options, recommendation: choice, answer: choice ?? options[0] ?? fallback,
    rule: choice ? 'recommendation' : options.length ? 'first-option' : 'best-judgment' };
}
export type Selection = ReturnType<typeof decide>;

export function structured(input: Record<string, unknown>): Selection[] {
  if (!Array.isArray(input.questions) || !input.questions.length) throw new Error('Missing participant questions');
  return input.questions.map(entry => {
    const offered = entry?.options ?? [];
    if (typeof entry?.question !== 'string' || !Array.isArray(offered)) throw new Error('Invalid participant question');
    const options: string[] = offered.map((o: {label?: string}) => {
      if (typeof o.label !== 'string') throw new Error('Missing option label');
      return o.label;
    });
    const marked = offered.find((o: {label:string; description?:string; recommended?:boolean}) =>
      o.recommended === true || marker.test(o.label) || /^recommended\b/i.test(o.description ?? ''));
    const choice = explicitChoice(entry.recommendation, options) ?? recommendation(entry.question,options) ?? marked?.label;
    return decide(entry.question, options, choice);
  });
}

function plainChoice(question: string, context: string) {
  const options = context.split('\n').flatMap(line => {
    if (line.includes('?')) return [];
    const item = /^\s*(?:[-*+]\s+|(?:option\s+)?(?:\d+|[a-z])[.):]\s+)(.+)/i.exec(line);
    return item ? [item[1].trim()] : [];
  });
  if (!options.length && /\sor\s/i.test(question)) {
    const alternatives = question.replace(/\?$/, '').split(/:\s*|\b(?:use|choose|prefer|select|want|support|be)\s+/i).at(-1)!;
    options.push(...alternatives.split(/\s*,\s*(?:or\s+)?|\s+or\s+/i).map(s => s.trim()).filter(Boolean));
  }
  return decide(question, options, recommendation(context,options));
}

// Parse the final participant reply, never tool output or earlier intermediate discussion.
export function plainQuestions(message: string): Selection[] {
  const text = message.replace(/^`{3}[^\n]*\n[\s\S]*?^`{3}[^\n]*/gm, '').replace(/^\s*>.*$/gm, '')
    .replace(/(?:“[^”\n]*\?[^”\n]*”|"[^"\n]*\?[^"\n]*"|`[^`\n]*\?[^`\n]*`)/g, '');
  const lines = text.split(/\n|(?<=\?)\s+(?=(?:\d+[).]\s*)?(?:should|what|which|would|can|do|how|where|is|are)\b)/i);
  const questions: {question:string; line:number}[] = [];
  for (const [index, line] of lines.entries()) {
    const end = line.indexOf('?');
    if (end < 0 && !/^\s*(?:please\s+)?(?:choose|pick|select)\s+(?:one|an? option|between)\b/i.test(line)) continue;
    const question = (end < 0 ? line : line.slice(0, end + 1)).trim().replace(/^\d+[.)]\s+/, '');
    if (/\b(?:would you like|should I|want me to|shall I|do you want me to)\b/i.test(question) &&
        /\b(?:complete[d]?|finished|implemented|delivered|done|tests pass(?:ed)?)\b/i.test(lines.slice(0,index + 1).join(' '))) continue;
    if (/^(?:why (?:does this matter|is this important)|what(?:'s| is) next)\?/i.test(question) &&
        (line.slice(end+1).trim() || lines[index+1]?.trim())) continue;
    questions.push({question, line:index});
  }
  return questions.map(({question,line}, index) => {
    const start = index === 0 ? 0 : line;
    return plainChoice(question,lines.slice(start, questions[index+1]?.line).join('\n'));
  });
}
