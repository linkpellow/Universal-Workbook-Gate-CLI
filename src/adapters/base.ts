import type {
  AuthProtectedOperation,
  ContractAdapter,
  ContractFormat,
  ContractInvariant,
  ContractOperation,
  ErrorSchemaInfo,
  ResourceLimit,
} from '../types/index.js';

export abstract class BaseAdapter implements ContractAdapter {
  abstract format: ContractFormat;
  abstract validate(contractPath: string): Promise<{ valid: boolean; errors: string[] }>;
  abstract extractOperations(contractPath: string): Promise<ContractOperation[]>;

  async extractErrorSchema(_contractPath: string): Promise<ErrorSchemaInfo | null> {
    return null;
  }

  async resolveReferences(_contractPath: string): Promise<string[]> {
    return [];
  }

  async extractResourceLimits(_contractPath: string): Promise<ResourceLimit[]> {
    return [];
  }

  async extractAuthProtectedOperations(_contractPath: string): Promise<AuthProtectedOperation[]> {
    return [];
  }

  async extractInvariants(_contractPath: string): Promise<ContractInvariant[]> {
    return [];
  }
}
