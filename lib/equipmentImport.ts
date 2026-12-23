import * as XLSX from "xlsx";
import { normalizeEquipmentSerial } from "@/lib/equipmentSerial";

export type EquipmentImportRow = {
    sheet: number;
    row: number;
    brand: string;
    model: string;
    serialNumber: string;
    provider: string;
    client: string;
    location: string;
    worksite: string;
    certificateUrl: string;
    certificateName: string;
    certificateReference: string;
    certificateIndicator: CalibrationIndicator;
    certifiedAt: string | null;
    calibrationIndicator: CalibrationIndicator;
    expiresAt: string | null;
    expiryIndicator: CalibrationIndicator;
    rentedAt: string | null;
    price: number;
    priceWithVat: number;
    subleased: boolean | null;
    subleaseIndicator: "NO_APLICA" | null;
};
type CalibrationIndicator = "SIN_CALIBRACION" | "NO_APLICA" | null;

export type ImportIssue = { sheet: number; row: number; message: string };
export type ParsedEquipmentImport = { rows: EquipmentImportRow[]; issues: ImportIssue[]; warnings: ImportIssue[] };

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim().replace(/\s+/g, " ");

const HEADERS = [
    "EQUIPOS", "MODELO", "N DE SERIE", "EMPRESA", "CONTRATO", "ARCHIVO",
    "CALIBRACION", "CALIBRACION VENCIMIENTO", "PRECIO", "PRECIO CON IVA", "SUBARRIENDO", "OBRA", "ARRIENDO",
] as const;
type Header = typeof HEADERS[number];
const HEADER_ALIASES: Record<string, Header> = {
    "NUMERO DE SERIE": "N DE SERIE", "NO DE SERIE": "N DE SERIE",
    "ARCHIVO DE CALIBRACION": "ARCHIVO",
    "FECH DE CALIBRACION": "CALIBRACION", "FECHA DE CALIBRACION": "CALIBRACION",
    "FECHA DE CALIBRACION VENCIMIENTO": "CALIBRACION VENCIMIENTO",
    "PRECIO NETO": "PRECIO", "PRECION CON IVA": "PRECIO CON IVA",
    "FECHA DE ARRIENDO": "ARRIENDO",
};

function text(cell: XLSX.CellObject | undefined): string {
    if (!cell || cell.v == null) return "";
    return String(cell.w ?? cell.v).trim();
}

function indicator(cell: XLSX.CellObject | undefined): CalibrationIndicator {
    const value = normalize(text(cell)).replace(/ /g, "");
    if (value === "SC") return "SIN_CALIBRACION";
    if (value === "NA") return "NO_APLICA";
    return null;
}

function isPlaceholder(cell: XLSX.CellObject | undefined): boolean {
    const value = text(cell);
    return !value || /^[-–—\s]+$/.test(value) || indicator(cell) !== null;
}

function dateValue(cell: XLSX.CellObject | undefined, date1904: boolean): string | null {
    if (!cell || cell.v == null || isPlaceholder(cell)) return null;
    let year: number, month: number, day: number;
    if (cell.v instanceof Date) {
        year = cell.v.getUTCFullYear(); month = cell.v.getUTCMonth() + 1; day = cell.v.getUTCDate();
    } else if (typeof cell.v === "number") {
        const parsed = XLSX.SSF.parse_date_code(cell.v, { date1904 });
        if (!parsed) throw new Error("Fecha inválida.");
        year = parsed.y; month = parsed.m; day = parsed.d;
    } else {
        const value = String(cell.v).trim();
        const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
        const local = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(value);
        if (iso) { year = Number(iso[1]); month = Number(iso[2]); day = Number(iso[3]); }
        else if (local) { year = Number(local[3]); month = Number(local[2]); day = Number(local[1]); }
        else throw new Error("Fecha inválida; usa día/mes/año.");
    }
    const date = new Date(Date.UTC(year, month - 1, day));
    if (year < 1900 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        throw new Error("Fecha inválida.");
    }
    return date.toISOString().slice(0, 10);
}

function certificate(cell: XLSX.CellObject | undefined) {
    const name = isPlaceholder(cell) ? "" : text(cell);
    const target = cell?.l?.Target?.trim() ?? "";
    const address = target || name;
    let url = "";
    if (address) {
        try {
            const parsed = new URL(address);
            if (parsed.protocol === "http:" || parsed.protocol === "https:") url = address;
        } catch { /* A filename or local reference is not a web URL. */ }
    }
    return {
        certificateUrl: url,
        certificateName: name === url ? "" : name,
        certificateReference: target && target !== url && target !== name ? target : "",
        certificateIndicator: indicator(cell),
    };
}

function priceValue(cell: XLSX.CellObject | undefined): number {
    if (cell?.t === "e" || (cell?.f && cell.v == null)) throw new Error("Precio sin resultado válido.");
    if (!cell || cell.v == null || cell.v === "") return 0;
    if (cell.z && XLSX.SSF.is_date(cell.z)) throw new Error("Precio contiene una fecha.");
    if (typeof cell.v === "number" && Number.isFinite(cell.v) && cell.v >= 0) return cell.v;
    const value = String(cell.v).trim().replace(/[$\s]/g, "");
    if (/^\d+\.\d{1,2}$/.test(value)) return Number(value);
    if (!/^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/.test(value)) throw new Error("Precio inválido.");
    const parsed = Number(value.replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(parsed)) throw new Error("Precio inválido.");
    return parsed;
}

function booleanValue(cell: XLSX.CellObject | undefined, date1904: boolean): { value: boolean | null; wasDate: boolean } {
    if (!cell || cell.v == null || cell.v === "" || indicator(cell) === "NO_APLICA") return { value: null, wasDate: false };
    if ((cell.z && XLSX.SSF.is_date(cell.z)) || cell.v instanceof Date) {
        return { value: true, wasDate: true };
    }
    if (typeof cell.v === "string") {
        const match = /^\s*(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[\/.-]\d{1,2}[\/.-](?:\d{4}|\d{2}))(?:[ T]\d{1,2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?\s*$/i.exec(cell.v);
        if (match) {
            const date = match[1].replace(/^(\d{1,2}[\/.-]\d{1,2}[\/.-])(\d{2})$/, (_value, prefix: string, year: string) => `${prefix}20${year}`);
            dateValue({ t: "s", v: date }, date1904);
            return { value: true, wasDate: true };
        }
    }
    if (typeof cell.v === "boolean") return { value: cell.v, wasDate: false };
    const value = normalize(String(cell.v));
    if (["SI", "TRUE", "VERDADERO", "1"].includes(value)) return { value: true, wasDate: false };
    if (["NO", "FALSE", "FALSO", "0"].includes(value)) return { value: false, wasDate: false };
    throw new Error("Subarriendo debe ser sí o no.");
}

export function parseEquipmentWorkbook(buffer: ArrayBuffer): ParsedEquipmentImport {
    const book = XLSX.read(buffer, { type: "array", cellNF: true });
    if (book.SheetNames.length < 3) throw new Error("El archivo debe tener al menos tres hojas.");
    const rows: EquipmentImportRow[] = [];
    const issues: ImportIssue[] = [];
    const warnings: ImportIssue[] = [];
    const date1904 = Boolean(book.Workbook?.WBProps?.date1904);
    for (let sheetIndex = 0; sheetIndex < 3; sheetIndex++) {
        const sheet = book.Sheets[book.SheetNames[sheetIndex]];
        if (!sheet["!ref"]) throw new Error(`La hoja ${sheetIndex + 1} está vacía.`);
        const range = XLSX.utils.decode_range(sheet["!ref"]);
        if (range.e.r > 5000 || range.e.c - range.s.c > 100) {
            throw new Error(`La hoja ${sheetIndex + 1} supera el límite de filas o columnas.`);
        }
        let headerRow = -1;
        const columns = new Map<Header, number>();
        for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 24); r++) {
            const found = new Map<Header, number>();
            for (let c = range.s.c; c <= range.e.c; c++) {
                const raw = normalize(text(sheet[XLSX.utils.encode_cell({ r, c })]));
                const name = HEADER_ALIASES[raw] ?? raw;
                if (HEADERS.includes(name as Header)) found.set(name as Header, c);
            }
            const hasIdentity = (["EQUIPOS", "MODELO", "N DE SERIE"] as const).some((name) => found.has(name));
            if (found.size >= 2 && hasIdentity && (sheetIndex === 2 || found.has("EMPRESA"))) {
                headerRow = r; found.forEach((v, k) => columns.set(k, v)); break;
            }
        }
        if (headerRow < 0) throw new Error(`Faltan columnas requeridas en la hoja ${sheetIndex + 1}.`);
        for (let r = headerRow + 1; r <= range.e.r; r++) {
            const cell = (name: Header) => {
                const c = columns.get(name);
                return c === undefined ? undefined : sheet[XLSX.utils.encode_cell({ r, c })];
            };
            if (HEADERS.filter((name) => name !== "SUBARRIENDO").every((name) => !text(cell(name)) && !cell(name)?.l?.Target && !cell(name)?.f)) continue;
            try {
                const providerCell = cell("EMPRESA");
                if (providerCell?.t === "e" || (providerCell?.f && providerCell.v == null)) throw new Error("EMPRESA contiene un error o una fórmula sin resultado.");
                const optionalCell = (name: "EQUIPOS" | "MODELO" | "CONTRATO" | "ARCHIVO" | "OBRA") => {
                    const value = cell(name);
                    if (value?.t === "e" || (value?.f && value.v == null)) {
                        warnings.push({ sheet: sheetIndex + 1, row: r + 1, message: `${name} sin resultado válido; se dejará en blanco.` });
                        return undefined;
                    }
                    return value;
                };
                const storageLayout = sheetIndex === 2 && !columns.has("CONTRATO");
                const storageValue = text(cell("EMPRESA"));
                const storageStatus = ["CALIBRACION", "EXTRAVIADO"].includes(normalize(storageValue));
                const serialCell = cell("N DE SERIE");
                const invalidSerial = serialCell?.t === "e" || Boolean(serialCell?.f && serialCell.v == null);
                if (invalidSerial) warnings.push({ sheet: sheetIndex + 1, row: r + 1, message: "Número de serie sin resultado válido; se dejará en blanco." });
                const readPrice = (name: "PRECIO" | "PRECIO CON IVA") => {
                    try { return priceValue(cell(name)); }
                    catch {
                        warnings.push({ sheet: sheetIndex + 1, row: r + 1, message: `${name} no válido; se usará cero.` });
                        return 0;
                    }
                };
                const readDate = (name: "CALIBRACION" | "CALIBRACION VENCIMIENTO" | "ARRIENDO") => {
                    try {
                        const value = cell(name);
                        if (value?.t === "e" || (value?.f && value.v == null)) throw new Error("Celda sin resultado válido.");
                        return dateValue(value, date1904);
                    } catch {
                        warnings.push({ sheet: sheetIndex + 1, row: r + 1, message: `${name} no válida; se dejará sin fecha.` });
                        return null;
                    }
                };
                let sublease: { value: boolean | null; wasDate: boolean };
                try {
                    const value = cell("SUBARRIENDO");
                    if (value?.t === "e" || (value?.f && value.v == null)) throw new Error("Celda sin resultado válido.");
                    sublease = booleanValue(value, date1904);
                } catch {
                    warnings.push({ sheet: sheetIndex + 1, row: r + 1, message: "SUBARRIENDO no válido; se dejará sin indicar." });
                    sublease = { value: null, wasDate: false };
                }
                if (sublease.wasDate) warnings.push({ sheet: sheetIndex + 1, row: r + 1, message: "SUBARRIENDO contiene una fecha; se usará sí y se omitirá la fecha." });
                rows.push({
                    sheet: sheetIndex + 1, row: r + 1,
                    brand: text(optionalCell("EQUIPOS")), model: text(optionalCell("MODELO")),
                    serialNumber: invalidSerial ? "" : normalizeEquipmentSerial(text(serialCell)), provider: storageLayout ? "" : storageValue,
                    client: storageLayout && storageStatus ? storageValue : text(optionalCell("CONTRATO")),
                    location: storageLayout && !storageStatus ? storageValue : "",
                    worksite: text(optionalCell("OBRA")),
                    ...certificate(optionalCell("ARCHIVO")),
                    certifiedAt: readDate("CALIBRACION"),
                    calibrationIndicator: indicator(cell("CALIBRACION")),
                    expiresAt: readDate("CALIBRACION VENCIMIENTO"),
                    expiryIndicator: indicator(cell("CALIBRACION VENCIMIENTO")),
                    rentedAt: readDate("ARRIENDO"),
                    price: readPrice("PRECIO"), priceWithVat: readPrice("PRECIO CON IVA"),
                    subleased: sublease.value,
                    subleaseIndicator: indicator(cell("SUBARRIENDO")) === "NO_APLICA" ? "NO_APLICA" : null,
                });
            } catch (error) {
                issues.push({ sheet: sheetIndex + 1, row: r + 1, message: error instanceof Error ? error.message : "Fila inválida." });
            }
        }
    }
    const serials = new Set<string>();
    const validRows = rows.filter((row) => {
        let message = "";
        if (!row.brand || !row.model) warnings.push({ sheet: row.sheet, row: row.row, message: "Falta EQUIPOS o MODELO; se dejará en blanco." });
        if (row.serialNumber && serials.has(row.serialNumber.toLocaleUpperCase())) message = "Número de serie repetido en el archivo.";
        if (!message && row.serialNumber) serials.add(row.serialNumber.toLocaleUpperCase());
        if (message) issues.push({ sheet: row.sheet, row: row.row, message });
        return !message;
    });
    return { rows: validRows, issues, warnings };
}
