export type PromptExample = { input: string; output: string };

export interface PromptStructureRequest {
  system?: string;
  developer?: string;
  user?: string;
  context?: string;
  examples?: PromptExample[];
  outputRequirements?: string;
}

export type PromptTechnique =
  | 'zero-shot'
  | 'one-shot'
  | 'few-shot'
  | 'role-task-context'
  | 'delimiter'
  | 'constraints';

export type PromptFieldType =
  'string' | 'number' | 'boolean' | 'object' | 'array' | 'enum';

export interface PromptOutputField {
  name: string;
  type: PromptFieldType;
  required?: boolean;
  description?: string;
  enumValues?: string[];
  properties?: PromptOutputField[];
  itemType?: Exclude<PromptFieldType, 'array'>;
  itemEnumValues?: string[];
}

export interface PromptTemplateVariable {
  name: string;
  required: boolean;
  defaultValue?: string;
  description?: string;
}

export interface PromptTemplateVersion {
  id: string;
  version: number;
  name: string;
  description: string;
  template: string;
  variables: PromptTemplateVariable[];
  createdAt: string;
  changeNote: string;
}

export interface PromptTemplate {
  id: string;
  name: string;
  description: string;
  template: string;
  variables: PromptTemplateVariable[];
  currentVersion: number;
  createdAt: string;
  updatedAt: string;
  versions: PromptTemplateVersion[];
}

export interface PromptRegressionCase {
  id: string;
  name: string;
  inputs: Record<string, string>;
  versionId?: string;
  expectedPromptContains?: string[];
  expectedPromptNotContains?: string[];
  mockOutputFixture?: string;
  expectedOutputEquals?: string;
  expectedOutputContains?: string[];
  expectedOutputJsonValid?: boolean;
}
