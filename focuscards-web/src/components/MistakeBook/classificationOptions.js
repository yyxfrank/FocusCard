export const recordTypes = [
  { id: 'problem', name: 'Problem', definition: 'A mistake associated with a specific question or exercise.' },
  { id: 'concept', name: 'Concept', definition: 'A conceptual knowledge gap that does not necessarily originate from a specific question.' },
];

export const errorCategories = [
  {
    id: 'knowledge_gap',
    name: 'Knowledge gap',
    definition: 'You had never learned or had not yet understood the knowledge needed for this step.',
  },
  {
    id: 'misunderstanding',
    name: 'Misunderstanding',
    definition: 'You held an incorrect belief about a concept or misread what the question or its information meant.',
  },
  {
    id: 'retrieval_failure',
    name: 'Retrieval failure',
    definition: 'You had learned the required knowledge but could not recall it when you needed it.',
  },
  {
    id: 'condition_omission',
    name: 'Condition omission',
    definition: 'You overlooked a relevant condition, constraint or assumption, such as a domain restriction.',
  },
  {
    id: 'reasoning_error',
    name: 'Reasoning error',
    definition: 'You understood the relevant information but made an invalid inference, built the wrong model, chose the wrong formula or relied on a guess.',
  },
  {
    id: 'execution_error',
    name: 'Execution error',
    definition: 'You chose the correct method but made a mistake while carrying it out, such as a sign or arithmetic error.',
  },
];
