"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import HomePanel from "../HomePanel";
import { WorkspaceContext, type EquipmentSelection } from "./WorkspaceContext";

export default function PanelWorkspace({ children }: { children: ReactNode }) {
    const path = usePathname();
    const router = useRouter();
    const { data: session } = useSession();
    const isPanel = path === "/mainPanel";
    const isEquipment = path === "/equipos";
    const [visitedPanel, setVisitedPanel] = useState(isPanel);
    const [pickingEquipment, setPickingEquipment] = useState(false);
    const [equipmentSelection, setEquipmentSelection] = useState<EquipmentSelection | null>(null);
    const previousPath = useRef(path);
    const previousUserId = useRef(session?.user?.id);

    useEffect(() => {
        if (isPanel) setVisitedPanel(true);
        else if (!isEquipment) setVisitedPanel(false);
        if (previousPath.current === "/equipos" && !isEquipment) setPickingEquipment(false);
        previousPath.current = path;
    }, [isPanel, isEquipment, path]);

    useEffect(() => {
        if (previousUserId.current !== session?.user?.id) {
            setPickingEquipment(false);
            setEquipmentSelection(null);
            previousUserId.current = session?.user?.id;
        }
    }, [session?.user?.id]);

    const openEquipmentPicker = useCallback(() => {
        setPickingEquipment(true);
        router.push("/equipos");
    }, [router]);
    const returnFromEquipment = useCallback((equipmentId?: string) => {
        if (equipmentId && pickingEquipment) {
            setEquipmentSelection({ id: equipmentId });
        }
        setPickingEquipment(false);
        router.push("/mainPanel");
    }, [pickingEquipment, router]);
    const clearEquipmentSelection = useCallback(() => setEquipmentSelection(null), []);

    return (
        <WorkspaceContext.Provider value={{ pickingEquipment, equipmentSelection, openEquipmentPicker, returnFromEquipment, clearEquipmentSelection }}>
            {visitedPanel && (isPanel || isEquipment) && (
                <div className="main-panel-page" hidden={!isPanel} key={session?.user?.id ?? "anonymous"}>
                    <HomePanel />
                </div>
            )}
            {children}
        </WorkspaceContext.Provider>
    );
}
