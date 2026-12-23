"use client";

import { createContext, useContext } from "react";

export type EquipmentSelection = { id: string };
export type Workspace = {
    pickingEquipment: boolean;
    equipmentSelection: EquipmentSelection | null;
    openEquipmentPicker: () => void;
    returnFromEquipment: (equipmentId?: string) => void;
    clearEquipmentSelection: () => void;
};

export const WorkspaceContext = createContext<Workspace | null>(null);

export function usePanelWorkspace() {
    const workspace = useContext(WorkspaceContext);
    if (!workspace) throw new Error("PanelWorkspace no está disponible.");
    return workspace;
}
