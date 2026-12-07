import { expect, test } from 'vitest';
import { fallback, plainQuestions, structured } from '../../src/operator/clarification.ts';

test('An explicit recommendation in the second position is selected in a structured dialog and in plain text. [AC0014.1]',()=>{
  const question='Which format should I use?';
  const [dialog]=structured({questions:[{question,options:[{label:'Compact'},{label:'Detailed',description:'Recommended for clarity'}]}]});
  const [written]=plainQuestions(question+'\n1. Compact\n2. Detailed\nI recommend the second option.');
  for(const selection of [dialog,written]) expect(selection).toEqual({question,options:['Compact','Detailed'],recommendation:'Detailed',answer:'Detailed',rule:'recommendation'});
});
test('Options without an explicit recommendation receive the first option in presentation order. [AC0014.2]',()=>{
  expect(plainQuestions('Which size should I use: large or small?')[0]).toMatchObject({options:['large','small'],answer:'large',rule:'first-option'});
});

test.each([
  {list:'1. Short\n2. Short report', recommendation:'option 2'},
  {list:'A. Short\nB. Short report', recommendation:'option B'},
  {list:'- Short\n- Short report', recommendation:'Short report for the summary'},
])('resolves the recommendation "$recommendation" to its full option label', ({list, recommendation}) => {
  const question = 'Which format should I use?';
  const options = ['Short', 'Short report'];
  const expected = [{question, options, recommendation:'Short report', answer:'Short report', rule:'recommendation'}];
  expect(plainQuestions([question, list, 'I recommend ' + recommendation + '.'].join('\n'))).toEqual(expected);
  expect(structured({questions:[{question, options:options.map(label => ({label})), recommendation}]})).toEqual(expected);
});
test('An open question without options or a recommendation receives the fixed best-judgment reply. [AC0014.3]',()=>{
  expect(plainQuestions('How should I name this?')[0]).toMatchObject({options:[],answer:'Use your best judgment and proceed.',rule:'best-judgment'});
});
test('A message with several blocking questions receives the independently selected answers in question order. [AC0014.4]',()=>{
  const questions='Which style should I use: plain or verbose? I recommend verbose.\nWhich number should I choose: one or two?\nHow should I name it?';
  expect(plainQuestions(questions).map(q=>q.answer)).toEqual(['verbose','one',fallback]);
});
test('An explicit recommendation made without an option list is returned as the answer. [AC0014.8]',()=>{
  expect(plainQuestions('How should I store drafts? I recommend SQLite.')[0]).toMatchObject({answer:'SQLite',recommendation:'SQLite',options:[]});
});
test('quoted examples, embedded questions and answered rhetorical questions are excluded',()=>{
  expect(plainQuestions('> Which one?\n```json\n{"help":"Proceed?"}\n```\nThe label reads “Continue?”\nWhy does this matter? It keeps the output consistent.')).toEqual([]);
});
