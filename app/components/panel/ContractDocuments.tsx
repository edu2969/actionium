"use client";

import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FiCheckCircle, FiFileText, FiPlus, FiUpload } from "react-icons/fi";
import type { DashboardContract, OrderDocumentType } from "@/lib/types";

type DocumentKind = "purchase-order" | "dispatch-guide";

const DOCUMENTS: Array<{ kind: DocumentKind; label: string; short: string }> = [
    { kind: "dispatch-guide", label: "Guía de despacho", short: "GD" },
];

export default function ContractDocuments({ contract }: { contract: DashboardContract }) {
    const queryClient = useQueryClient();
    const inputId = useId();
    const requestRef = useRef<XMLHttpRequest | null>(null);
    const helpRef = useRef<HTMLSpanElement>(null);
    const [dragging, setDragging] = useState<DocumentKind | null>(null);
    const [upload, setUpload] = useState<{ kind: DocumentKind; progress: number } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [helpOpen, setHelpOpen] = useState(false);
    const orderDocumentType: OrderDocumentType = contract.orderDocumentType ?? "OC";
    const orderDocumentLabels: Record<OrderDocumentType, string> = {
        OC: "Orden de compra",
        HES: "Hoja de estado de servicio",
        EDP: "Estado de progreso",
    };
    const documentsToShow = [
        { kind: "purchase-order" as const, label: orderDocumentLabels[orderDocumentType], short: orderDocumentType },
        ...DOCUMENTS,
    ];
    const [documents, setDocuments] = useState({
        "purchase-order": { url: contract.purchaseOrderUrl, name: contract.purchaseOrderName },
        "dispatch-guide": { url: contract.dispatchGuideUrl, name: contract.dispatchGuideName },
    });

    useEffect(() => {
        setDocuments({
            "purchase-order": { url: contract.purchaseOrderUrl, name: contract.purchaseOrderName },
            "dispatch-guide": { url: contract.dispatchGuideUrl, name: contract.dispatchGuideName },
        });
    }, [contract.purchaseOrderUrl, contract.purchaseOrderName, contract.dispatchGuideUrl, contract.dispatchGuideName]);

    useEffect(() => () => {
        requestRef.current?.abort();
    }, []);

    useEffect(() => {
        if (!helpOpen) return;
        const closeOnOutsidePress = (event: PointerEvent) => {
            if (event.target instanceof Node && !helpRef.current?.contains(event.target)) {
                setHelpOpen(false);
            }
        };
        document.addEventListener("pointerdown", closeOnOutsidePress);
        return () => document.removeEventListener("pointerdown", closeOnOutsidePress);
    }, [helpOpen]);

    const uploadFile = (kind: DocumentKind, file?: File) => {
        if (!file || requestRef.current) return;
        if (!["application/pdf", "image/png", "image/jpeg"].includes(file.type) || file.size === 0 || file.size > 10 * 1024 * 1024) {
            setError("Usa un PDF, PNG o JPG de hasta 10 MB.");
            return;
        }
        setError(null);
        setUpload({ kind, progress: 0 });
        const request = new XMLHttpRequest();
        requestRef.current = request;
        request.open("POST", `/api/contracts/${encodeURIComponent(contract.id)}/documents/${kind}`);
        request.responseType = "json";
        request.upload.onprogress = (event) => {
            if (event.lengthComputable) {
                setUpload({ kind, progress: Math.round((event.loaded / event.total) * 100) });
            }
        };
        request.onerror = () => {
            requestRef.current = null;
            setUpload(null);
            setError("No se pudo subir el documento. Revisa tu conexión.");
        };
        request.onload = () => {
            requestRef.current = null;
            setUpload(null);
            const result = request.response as { url?: string; fileName?: string; error?: string } | null;
            const url = result?.url;
            if (request.status < 200 || request.status >= 300 || !url) {
                setError(result?.error || "No se pudo subir el documento.");
                return;
            }
            setDocuments((current) => ({ ...current, [kind]: { url, name: result?.fileName ?? null } }));
            void Promise.all([
                queryClient.invalidateQueries({ queryKey: ["panel-data"] }, { throwOnError: true }),
                queryClient.invalidateQueries({ queryKey: ["enterprise-contracts"] }, { throwOnError: true }),
            ]).catch(() => setError("El documento se guardó, pero no se pudo actualizar el panel. Recarga para ver las alertas."));
        };
        const body = new FormData();
        body.append("file", file);
        request.send(body);
    };

    const onDrop = (event: DragEvent<HTMLDivElement>, kind: DocumentKind) => {
        event.preventDefault();
        setDragging(null);
        uploadFile(kind, event.dataTransfer.files[0]);
    };

    return (
        <fieldset className="contract-projects-fieldset contract-documents">
            <legend>
                DOCUMENTOS OBLIGATORIOS
                <span
                    ref={helpRef}
                    className={`contract-documents-help${helpOpen ? " is-open" : ""}`}
                    onMouseEnter={() => setHelpOpen(true)}
                    onMouseLeave={(event) => {
                        if (!event.currentTarget.contains(document.activeElement)) setHelpOpen(false);
                    }}
                >
                    <button
                        type="button"
                        aria-label="Información sobre documentos obligatorios"
                        aria-describedby={`${inputId}-help`}
                        onFocus={() => setHelpOpen(true)}
                        onClick={() => setHelpOpen(true)}
                        onBlur={() => setHelpOpen(false)}
                        onKeyDown={(event) => {
                            if (event.key === "Escape") {
                                event.stopPropagation();
                                setHelpOpen(false);
                            }
                        }}
                    >
                        ?
                    </button>
                    <span className="contract-documents-tooltip" id={`${inputId}-help`} role="tooltip">
                        <span>OC: Orden de compra</span>
                        <span>HES: Hoja de estado de servicio</span>
                        <span>EDP: Estado de progreso</span>
                        <span>GD: Guía de despacho</span>
                        <span>Archivos no vacíos en PDF, PNG o JPG; máximo 10 MB.</span>
                    </span>
                </span>
            </legend>
            {documentsToShow.map(({ kind, label, short }) => {
                const { url, name } = documents[kind];
                const isUploading = upload?.kind === kind;
                const id = `${inputId}-${kind}`;
                return (
                    <div
                        key={kind}
                        className={`contract-document-dropzone${url ? " is-complete" : " is-required"}${dragging === kind ? " is-dragging" : ""}`}
                        onDragOver={(event) => { event.preventDefault(); if (!upload) setDragging(kind); }}
                        onDragLeave={() => setDragging(null)}
                        onDrop={(event) => onDrop(event, kind)}
                    >
                        <label className={`contract-document-replace${upload ? " is-disabled" : ""}`} htmlFor={id} title={`${url ? "Reemplazar" : "Subir"} ${label}`}>
                            <FiPlus aria-hidden="true" />
                        </label>
                        <input
                            id={id}
                            className="contract-document-input"
                            type="file"
                            accept="application/pdf,image/png,image/jpeg"
                            disabled={Boolean(upload)}
                            aria-label={`${url ? "Reemplazar" : "Subir"} ${label}`}
                            onChange={(event) => {
                                uploadFile(kind, event.target.files?.[0]);
                                event.target.value = "";
                            }}
                        />
                        <label className={`contract-document-target${upload ? " is-disabled" : ""}`} htmlFor={id}>
                            <span className="contract-document-icon" aria-hidden="true"><FiFileText /><FiUpload /></span>
                            <strong>{short}</strong>
                        </label>
                        {url && !isUploading && (
                            <a className="contract-document-filename" href={`/api/contracts/${encodeURIComponent(contract.id)}/documents/${kind}`} download title={name || "Documento cargado"}>
                                <FiCheckCircle aria-hidden="true" />
                                <span>{name || "Documento cargado"}</span>
                            </a>
                        )}
                        {isUploading && (
                            <div className="contract-document-progress">
                                <span role="status">{upload.progress === 100 ? "Procesando..." : `Subiendo ${upload.progress}%`}</span>
                                <progress max="100" value={upload.progress} aria-label={`Carga de ${label}`} />
                            </div>
                        )}
                    </div>
                );
            })}
            {error && <p className="control-panel-form-error" role="alert">{error}</p>}
        </fieldset>
    );
}
