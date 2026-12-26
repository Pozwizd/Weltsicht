import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context';
import {
  parseCustomCompactionType,
  parseCustomMemoryType,
  type CustomCompactionTypeSpec,
  type CustomMemoryTypeSpec,
} from '../../shared/workflow.js';
import { WorkspaceDoc, type WorkspaceAccess } from '../docs.js';
import { ApiError } from '../errors.js';

export function createCustomTypeService({ harness, workspace }: WorkspaceAccess) {
  return {
    customTypes: async (): Promise<{
      memoryTypes: CustomMemoryTypeSpec[];
      compactionTypes: CustomCompactionTypeSpec[];
    }> => {
      const state = await workspace();
      return {
        memoryTypes: JSON.parse(JSON.stringify(state.customMemoryTypes ?? [])) as CustomMemoryTypeSpec[],
        compactionTypes: JSON.parse(
          JSON.stringify(state.customCompactionTypes ?? []),
        ) as CustomCompactionTypeSpec[],
      };
    },
    saveCustomMemoryType: async (raw: unknown): Promise<CustomMemoryTypeSpec> => {
      let spec: CustomMemoryTypeSpec;
      try {
        spec = parseCustomMemoryType(raw);
      } catch (error) {
        throw new ApiError(400, error instanceof Error ? error.message : 'Некорректный тип памяти.');
      }
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.customMemoryTypes ??= [];
        const idx = state.customMemoryTypes.findIndex((item) => item.id === spec.id);
        const now = Date.now();
        const saved: CustomMemoryTypeSpec = {
          ...spec,
          createdAt: idx >= 0 ? state.customMemoryTypes[idx].createdAt : now,
          updatedAt: now,
        };
        spec = saved;
        if (idx >= 0) state.customMemoryTypes[idx] = saved;
        else state.customMemoryTypes.push(saved);
      }, context);
      return JSON.parse(JSON.stringify(spec)) as CustomMemoryTypeSpec;
    },
    deleteCustomMemoryType: async (typeId: string): Promise<{ deleted: true; id: string }> => {
      const cleanId = typeId.trim();
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.customMemoryTypes = (state.customMemoryTypes ?? []).filter((item) => item.id !== cleanId);
      }, context);
      return { deleted: true, id: cleanId };
    },
    saveCustomCompactionType: async (raw: unknown): Promise<CustomCompactionTypeSpec> => {
      let spec: CustomCompactionTypeSpec;
      try {
        spec = parseCustomCompactionType(raw);
      } catch (error) {
        throw new ApiError(400, error instanceof Error ? error.message : 'Некорректный тип сжатия.');
      }
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.customCompactionTypes ??= [];
        const idx = state.customCompactionTypes.findIndex((item) => item.id === spec.id);
        const now = Date.now();
        const saved: CustomCompactionTypeSpec = {
          ...spec,
          createdAt: idx >= 0 ? state.customCompactionTypes[idx].createdAt : now,
          updatedAt: now,
        };
        spec = saved;
        if (idx >= 0) state.customCompactionTypes[idx] = saved;
        else state.customCompactionTypes.push(saved);
      }, context);
      return JSON.parse(JSON.stringify(spec)) as CustomCompactionTypeSpec;
    },
    deleteCustomCompactionType: async (typeId: string): Promise<{ deleted: true; id: string }> => {
      const cleanId = typeId.trim();
      await harness.commit(async (tx) => {
        const state = await tx.doc(WorkspaceDoc);
        state.customCompactionTypes = (state.customCompactionTypes ?? []).filter(
          (item) => item.id !== cleanId,
        );
      }, context);
      return { deleted: true, id: cleanId };
    },
  };
}
