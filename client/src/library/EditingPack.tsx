import { createContext, useContext, type ReactNode } from 'react';
import { cloudPackStore, type PackRef, type PackStore } from './packStore.js';

interface EditingPack {
  store: PackStore;
  packRef: PackRef;
}

const EditingPackContext = createContext<EditingPack | null>(null);

/** Какой пак открыт в редакторе и где он лежит — для заливки медиа. */
export function EditingPackProvider({ store, packRef, children }: EditingPack & { children: ReactNode }) {
  return <EditingPackContext.Provider value={{ store, packRef }}>{children}</EditingPackContext.Provider>;
}

/** Без провайдера — облачный пак с этим id, как было до локальных паков. */
export function useEditingPack(packId: string): EditingPack {
  return useContext(EditingPackContext) ?? { store: cloudPackStore, packRef: { location: 'cloud', id: packId } };
}
