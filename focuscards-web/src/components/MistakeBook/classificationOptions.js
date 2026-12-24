export const recordTypes = [
  { id: 'problem', name: 'Problem', definition: 'A mistake associated with a specific question or exercise.' },
  { id: 'concept', name: 'Concept', definition: 'A conceptual knowledge gap that does not necessarily originate from a specific question.' },
];

export const initialErrorTypes = [
  {
    id: 'calculation_execution',
    name: 'Calculation / Execution Error',
    definition: 'You knew the correct method, but made a calculation or execution mistake.',
  },
  {
    id: 'question_interpretation',
    name: 'Question Interpretation Error',
    definition: 'You misunderstood the question or misinterpreted its given information.',
  },
  {
    id: 'formula_application',
    name: 'Formula / Principle Application Error',
    definition: 'You selected or applied the wrong formula or principle for the conditions you had identified.',
  },
  {
    id: 'condition_omission',
    name: 'Condition / Assumption Omission',
    definition: 'You overlooked a relevant condition, constraint or assumption that determines whether a method applies.',
  },
  {
    id: 'problem_modelling',
    name: 'Problem Setup / Modelling Error',
    definition: 'You understood the information, but struggled to turn it into equations or a workable model.',
  },
  {
    id: 'conceptual_misunderstanding',
    name: 'Conceptual Misunderstanding',
    definition: 'Your underlying understanding of a concept or principle was incorrect.',
  },
  {
    id: 'recall_failure',
    name: 'Recall Failure',
    definition: 'You had learned this before but could not recall the required knowledge.',
  },
  {
    id: 'guess_unreliable_method',
    name: 'Guess / Unreliable Method',
    definition: 'You relied on guessing or an unreliable solution strategy.',
  },
];
