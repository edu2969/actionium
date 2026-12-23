const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function loadRoute(relativePath, overrides) {
    const filename = path.resolve(__dirname, "..", relativePath);
    const source = fs.readFileSync(filename, "utf8");
    const compiled = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            esModuleInterop: true,
            jsx: ts.JsxEmit.ReactJSX,
        },
        fileName: filename,
    }).outputText;
    const route = new Module(filename, module);
    route.filename = filename;
    route.paths = module.paths;
    route.require = (id) => {
        if (Object.hasOwn(overrides, id)) return overrides[id];
        return require(id);
    };
    route._compile(compiled, filename);
    return route.exports;
}

const response = {
    json(body, options = {}) {
        return { body, status: options.status ?? 200 };
    },
};
const constants = { USER_ROLE: { neo: 1, holding: 2 }, TASK_STATUS: { closed: 100 } };
const lean = (value) => ({ lean: async () => value });
const clientFieldsModule = (react) => loadRoute("app/components/panel/ClientFields.tsx", {
    react,
    "@/lib/clientImage": { getClientImageSrc: () => "" },
});
const equipmentSearchModule = loadRoute("lib/equipmentSearch.ts", {});
const equipmentSerialModule = loadRoute("lib/equipmentSerial.js", {});
const equipmentImportModule = loadRoute("lib/equipmentImport.ts", { "@/lib/equipmentSerial": equipmentSerialModule });
const equipmentStatusModule = loadRoute("lib/equipmentStatus.js", {});
const idleReact = { useRef: () => ({ current: null }), useState: (value) => [value, () => {}] };
const id = (value) => ({ toString: () => value, valueOf: () => value });

function setup(session) {
    const clients = [];
    const holdings = [];
    const contracts = [];
    const users = new Map([
        ["user-1", { avatarImg: "/profiles/ana.png" }],
        ["user-2", {}],
    ]);
    let failLink = false;
    let failCleanup = false;
    const clientModel = {
        async create(params) {
            const client = { ...params, _id: id(`client-${clients.length + 1}`) };
            clients.push(client);
            return client;
        },
        async deleteOne(filter) {
            if (failCleanup) throw new Error("cleanup failed");
            const index = clients.findIndex((client) => client._id === filter._id);
            if (index >= 0) clients.splice(index, 1);
        },
        find(filter) {
            return lean(clients.filter((client) => {
                if (filter._id) return filter._id.$in.includes(client._id);
                return client.name !== filter.name.$ne;
            }));
        },
    };
    const holdingModel = {
        async updateOne(filter, update) {
            if (failLink) throw new Error("link failed");
            let holding = holdings.find((item) => item.userId === filter.userId);
            if (!holding) {
                holding = { userId: filter.userId, enterpriseIds: [] };
                holdings.push(holding);
            }
            if (!holding.enterpriseIds.includes(update.$addToSet.enterpriseIds)) {
                holding.enterpriseIds.push(update.$addToSet.enterpriseIds);
            }
        },
        async distinct(field, filter) {
            assert.equal(field, "enterpriseIds");
            return holdings
                .filter((holding) => holding.userId === filter.userId)
                .flatMap((holding) => holding.enterpriseIds);
        },
    };
    const overrides = {
        "next/server": { NextResponse: response },
        "@/app/utils/auth": { auth: async () => session.current },
        "@/lib/mongodb": { connectMongoDB: async () => {} },
        "@/models/client": clientModel,
        "@/models/holdings": holdingModel,
        "@/models/user": {
            findById: (userId) => lean(users.get(userId) ?? null),
            find: (filter) => lean([...users.values()].filter((user) =>
                user.clientId && filter.clientId.$in.includes(user.clientId)
            )),
        },
        "@/models/contract": { find: (filter) => lean(contracts.filter((contract) =>
            filter.$or
                ? (contract.providerEnterpriseId
                    ? filter.$or[0].providerEnterpriseId.$in.includes(contract.providerEnterpriseId)
                    : filter.$or[1].vendorId.$in.includes(contract.vendorId))
                : contract.clientId === filter.clientId
        )) },
        "@/models/project": { find: () => lean([]) },
        "@/models/task": { find: () => lean([]) },
        "@/lib/contractProfitability": { calculateContractProfitability: () => null },
        "@/app/utils/constants": constants,
    };
    return {
        clients,
        holdings,
        contracts,
        users,
        addClient: clientModel.create,
        failLink: () => { failLink = true; },
        failCleanup: () => { failCleanup = true; },
        post: loadRoute("app/api/clients/route.js", overrides).POST,
        dashboard: loadRoute("app/api/company/dashboard/route.ts", overrides).GET,
    };
}

const request = (name) => ({ json: async () => ({ name }) });
const dashboardRequest = (archived = false) => ({
    nextUrl: new URL(`http://localhost/api/company/dashboard?archived=${archived}`),
});

test("importación XLSX lee tres hojas, fechas, enlaces y detecta filas inválidas", () => {
    const XLSX = require("xlsx");
    const headers = ["EQUIPOS", "MODELO", "N° DE SERIE", "EMPRESA", "CONTRATO", "ARCHIVO", "CALIBRACION", "CALIBRACION VENCIMIENTO", "PRECIO", "PRECIO CON IVA", "SUBARRIENDO"];
    const workbook = XLSX.utils.book_new();
    const first = XLSX.utils.aoa_to_sheet([
        headers,
        ["Instrumento", "M1", "A1", "NexxusIngeniería", "Cliente Uno", "Certificado", 45292, "31/12/2099", 1200, "1.428", "Sí"],
        ["Instrumento", "M1", "", "NexxusIngeniería", "Cliente", "", "", "", "", "", ""],
    ]);
    first.F2.l = { Target: "https://example.com/certificado" };
    XLSX.utils.book_append_sheet(workbook, first, "Nexxus");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        headers, ["Equipo", "M2", "DUP", "JPElectric", "CALIBRACION", "", "fecha incorrecta", "", "", "", ""],
        ["Equipo", "M2", "REP", "JPElectric", "Cliente", "", "", "", "", "", "no"],
    ]), "JP");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        headers, ["Equipo", "M2", "rep", "", "", "", "", "", "", "", ""],
    ]), "Bodega");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["esta hoja se ignora"]]), "Otra");
    const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
    const parsed = equipmentImportModule.parseEquipmentWorkbook(buffer);
    assert.equal(parsed.rows.length, 4);
    assert.deepEqual(parsed.rows[0], {
        sheet: 1, row: 2, brand: "Instrumento", model: "M1", serialNumber: "A1", provider: "NexxusIngeniería",
        client: "Cliente Uno", location: "", worksite: "", certificateUrl: "https://example.com/certificado",
        certificateName: "Certificado", certificateReference: "", certificateIndicator: null,
        certifiedAt: "2024-01-01", calibrationIndicator: null, expiresAt: "2099-12-31", expiryIndicator: null,
        rentedAt: null, price: 1200, priceWithVat: 1428, subleased: true, subleaseIndicator: null,
    });
    assert.equal(parsed.rows[1].serialNumber, "");
    assert.equal(parsed.rows[1].price, 0);
    assert.equal(parsed.rows[1].priceWithVat, 0);
    assert.deepEqual(parsed.issues.map(({ sheet, row }) => [sheet, row]), [[3, 2]]);
    assert.equal(parsed.rows[2].certifiedAt, null);
    assert.match(parsed.warnings[0].message, /CALIBRACION/);
});

test("importación reconoce columnas de cada hoja y conserva obra, ubicaciones e indicadores", () => {
    const XLSX = require("xlsx");
    const workbook = XLSX.utils.book_new();
    const first = ["EQUIPOS", "MODELO", "N° DE SERIE", "EMPRESA", "CONTRATO", "ARCHIVO", "ARRIENDO", "CALIBRACION", "CALIBRACION VENCIMIENTO", "PRECIO", "PRECIO CON IVA", "SUBARRIENDO"];
    const second = ["EQUIPOS", "MODELO", "N°DE SERIE", "OBRA", "ARCHIVO", "EMPRESA", "CONTRATO", "FECHA DE ARRIENDO", "FECH DE CALIBRACION", "FECHA DE CALIBRACION VENCIMIENTO", "PRECIO NETO", "PRECIO CON IVA", "SUBARRIENDO"];
    const third = ["EQUIPOS", "MODELO", "N° DE SERIE", "EMPRESA", "ARCHIVO DE CALIBRACION", "CALIBRACION", "CALIBRACION VENCIMIENTO", "PRECIO NETO", "PRECION CON IVA", "SUBARRIENDO"];
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        first, ["Equipo", "M", "N1", "NEXXUS", "Cliente", "certificado.pdf", "2025-12-14", "-", "-", "", "", false],
        ["Equipo", "M", "-----", "NEXXUS", "Cliente", "", "", "", "", "", "", false],
        ["", "", "", "", "", "", "", "", "", "", "", false],
    ]), "NEXXUS");
    const jp = XLSX.utils.aoa_to_sheet([
        second, ["Equipo", "M", "J1", 423, "cert.pdf", "J&P ELECTRIC", "EXTRAVIADO", "2025-11-10", "N/A", "S/C", 100, 119, false],
    ]);
    jp.E2.l = { Target: "https://example.com/cert.pdf" };
    XLSX.utils.book_append_sheet(workbook, jp, "J&P");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        third,
        ["Equipo", "M", "B1", "BODEGA MACUL", "S/C", "S/C", "N/A", "", "", false],
        ["Equipo", "M", "B2", "CALIBRACION", "archivo.pdf", "", "", "", "", false],
        ["Equipo", "M", "B3", "MAQUINA DE LAVADO", "", "", "", "", "", false],
        ["Equipo", "M", "B4", "EXTRAVIADO", "-", "-", "-", "", "", "N/A"],
        ["", "", "", "", "", "", "", "", "", false],
    ]), "BODEGA");
    const parsed = equipmentImportModule.parseEquipmentWorkbook(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
    assert.equal(parsed.rows.length, 7);
    assert.deepEqual(parsed.issues, []);
    const [nexxus, noSerial, jpRow, bodega, calibration, machine, lost] = parsed.rows;
    assert.equal(noSerial.serialNumber, "");
    assert.equal(nexxus.certificateName, "certificado.pdf");
    assert.equal(nexxus.certificateUrl, "");
    assert.equal(nexxus.rentedAt, "2025-12-14");
    assert.equal(jpRow.worksite, "423");
    assert.equal(jpRow.certificateUrl, "https://example.com/cert.pdf");
    assert.equal(jpRow.certificateName, "cert.pdf");
    assert.equal(jpRow.client, "EXTRAVIADO");
    assert.equal(jpRow.calibrationIndicator, "NO_APLICA");
    assert.equal(jpRow.expiryIndicator, "SIN_CALIBRACION");
    assert.equal(bodega.provider, "");
    assert.equal(bodega.location, "BODEGA MACUL");
    assert.equal(bodega.certificateIndicator, "SIN_CALIBRACION");
    assert.equal(bodega.calibrationIndicator, "SIN_CALIBRACION");
    assert.equal(bodega.expiryIndicator, "NO_APLICA");
    assert.equal(calibration.client, "CALIBRACION");
    assert.equal(machine.location, "MAQUINA DE LAVADO");
    assert.equal(lost.client, "EXTRAVIADO");
    assert.equal(lost.subleased, null);
    assert.equal(lost.subleaseIndicator, "NO_APLICA");
});

test("importación interpreta fechas Excel 1904 y usa cero ante un precio con error", () => {
    const XLSX = require("xlsx");
    const headers = ["EQUIPOS", "MODELO", "N° DE SERIE", "EMPRESA", "CONTRATO", "ARCHIVO", "CALIBRACION", "CALIBRACION VENCIMIENTO", "PRECIO", "PRECIO CON IVA", "SUBARRIENDO"];
    const workbook = XLSX.utils.book_new();
    workbook.Workbook = { WBProps: { date1904: true } };
    const sheet = XLSX.utils.aoa_to_sheet([
        headers,
        ["Equipo", "M", "1904", "Nexxus", "Cliente", "", 45292, "", "1.25", "", "no"],
        ["Equipo", "M", "ERROR", "Nexxus", "Cliente", "", "", "", "", "", ""],
    ]);
    sheet.G2.z = "yyyy-mm-dd";
    sheet.I3 = { t: "e", v: 7 };
    XLSX.utils.book_append_sheet(workbook, sheet, "Primera");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers]), "Segunda");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers]), "Tercera");
    const parsed = equipmentImportModule.parseEquipmentWorkbook(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
    assert.equal(parsed.rows[0].certifiedAt, "2028-01-02");
    assert.equal(parsed.rows[0].price, 1.25);
    assert.equal(parsed.rows[1].price, 0);
    assert.match(parsed.warnings[0].message, /PRECIO/);
});

test("importación admite series vacías, precios inválidos y fechas en subarriendo", () => {
    const XLSX = require("xlsx");
    const headers = ["EQUIPOS", "MODELO", "N° DE SERIE", "EMPRESA", "CONTRATO", "ARCHIVO", "CALIBRACION", "CALIBRACION VENCIMIENTO", "PRECIO", "PRECIO CON IVA", "SUBARRIENDO"];
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
        headers,
        ["Equipo", "M", "", "NEXXUS", "Cliente", "", "", "", "incorrecto", false, 46252],
        ["Equipo", "M", "-----", "NEXXUS", "Cliente", "", "", "", "", "", "18/08/2026"],
        ["Equipo", "M", "ABC", "NEXXUS", "Cliente", "", "", "", 10, 12, false],
        ["Equipo", "M", "abc", "NEXXUS", "Cliente", "", "", "", 10, 12, false],
        ["Equipo", "M", "", "NEXXUS", "Cliente", "", "", "", "", "", "18/08/26"],
        ["Equipo", "M", "", "NEXXUS", "Cliente", "", "", "", "", "", "2026-08-18 00:00:00"],
    ]);
    sheet.K2.z = "d/m/yyyy";
    XLSX.utils.book_append_sheet(workbook, sheet, "Primera");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers]), "Segunda");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers]), "Tercera");
    const parsed = equipmentImportModule.parseEquipmentWorkbook(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
    assert.deepEqual(parsed.rows.map((row) => row.serialNumber), ["", "", "ABC", "", ""]);
    assert.equal(parsed.rows[0].price, 0);
    assert.equal(parsed.rows[0].priceWithVat, 0);
    assert.equal(parsed.rows[0].subleased, true);
    assert.equal(parsed.rows[1].subleased, true);
    assert.equal(parsed.rows[3].subleased, true);
    assert.equal(parsed.rows[4].subleased, true);
    assert.deepEqual(parsed.issues.map((issue) => issue.row), [5]);
    assert.equal(parsed.warnings.length, 6);
});

test("importación admite datos de identificación vacíos y avisa valores inválidos", () => {
    const XLSX = require("xlsx");
    const headers = ["EQUIPOS", "MODELO", "EMPRESA", "CONTRATO", "ARCHIVO", "CALIBRACION", "CALIBRACION VENCIMIENTO", "PRECIO", "PRECIO CON IVA", "SUBARRIENDO"];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        headers, ["Equipo", "M", "NEXXUS", "", "", "fecha inválida", "", "", "", "desconocido"],
        ["", "M2", "NEXXUS", "", "", "", "", "", "", ""],
        ["Equipo", "", "NEXXUS", "", "", "", "", "", "", ""],
    ]), "Primera");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers]), "Segunda");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers]), "Tercera");
    const parsed = equipmentImportModule.parseEquipmentWorkbook(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
    assert.equal(parsed.rows.length, 3);
    assert.equal(parsed.rows[0].serialNumber, "");
    assert.equal(parsed.rows[0].certifiedAt, null);
    assert.equal(parsed.rows[0].subleased, null);
    assert.equal(parsed.rows[1].brand, "");
    assert.equal(parsed.rows[2].model, "");
    assert.equal(parsed.warnings.length, 4);
    assert.deepEqual(parsed.issues, []);
});

test("importación asigna cero cuando faltan las columnas de precio", () => {
    const XLSX = require("xlsx");
    const headers = ["EQUIPOS", "MODELO", "EMPRESA"];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers, ["Equipo", "M", "NEXXUS"]]), "Primera");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers]), "Segunda");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers]), "Tercera");
    const parsed = equipmentImportModule.parseEquipmentWorkbook(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
    assert.equal(parsed.rows[0].price, 0);
    assert.equal(parsed.rows[0].priceWithVat, 0);
    assert.equal(parsed.rows[0].serialNumber, "");
});

test("el estado refleja vencimientos posteriores sin perder el arrendatario ni alterar calibración", () => {
    const { effectiveEquipmentStatus } = equipmentStatusModule;
    const rented = { status: "ARRENDADO", renterId: "cliente", calibrationExpiresAt: "2025-01-02" };
    assert.equal(effectiveEquipmentStatus(rented, "2025-01-02"), "ARRENDADO");
    assert.equal(effectiveEquipmentStatus(rented, "2025-01-03"), "VENCIDO");
    assert.equal(effectiveEquipmentStatus({ ...rented, status: "VENCIDO" }, "2025-01-01"), "ARRENDADO");
    assert.equal(effectiveEquipmentStatus({ ...rented, status: "CALIBRACION" }, "2025-01-03"), "CALIBRACION");
    assert.equal(effectiveEquipmentStatus({ ...rented, status: "VENCIDO", expiryIndicator: "NO_APLICA" }, "2025-01-03"), "ARRENDADO");
    assert.equal(effectiveEquipmentStatus({ ...rented, status: "VENCIDO", renterId: null, rentedWithoutClient: true }, "2025-01-01"), "ARRENDADO");
    assert.equal(effectiveEquipmentStatus({ ...rented, status: "EXTRAVIADO", expiryIndicator: "SIN_CALIBRACION" }, "2025-01-03"), "EXTRAVIADO");
    assert.equal(effectiveEquipmentStatus({ ...rented, status: "En reparación" }, "2025-01-03"), "En reparación");
});

test("el listado muestra equipos vencidos y sus clientes arrendatarios", async () => {
    const own = "aaaaaaaaaaaaaaaaaaaaaaaa";
    const queries = [];
    const route = loadRoute("app/api/equipment/route.js", {
        "next/server": { NextResponse: response },
        "@/lib/holdingAccess": { holdingAccess: async () => ({ enterpriseIds: [own] }) },
        "@/lib/equipmentStatus": equipmentStatusModule,
        "@/models/client": { find: (filter) => ({ sort: () => lean([{ _id: own, name: "Dueña" }]), lean: async () => [{ _id: filter._id.$in[0], name: "Cliente" }] }) },
        "@/models/equipment": { find: (filter) => {
            queries.push(filter);
            const rows = [{ _id: "e1", status: "ARRENDADO", renterId: "cliente", calibrationExpiresAt: new Date("2001-01-01") }, { _id: "e2", status: "DISPONIBLE" }, { _id: "e3", status: "DISPONIBLE" }, { _id: "e4", status: "EXTRAVIADO" }];
            const selected = filter._id?.$in ? rows.filter((row) => filter._id.$in.includes(row._id)) : rows;
            const chain = { sort: () => chain, lean: async () => selected };
            return chain;
        } },
    });
    const result = await route.GET({ url: "http://localhost/api/equipment" });
    assert.equal(result.body.equipment[0].status, "VENCIDO");
    assert.equal(result.body.equipment[0].renterId, "cliente");
    assert.equal(result.body.renters[0].name, "Cliente");
    assert.equal(result.body.hasMore, undefined);
    const firstPage = await route.GET({ url: "http://localhost/api/equipment?limit=1&skip=0&q=ser%20(1&statuses=DISPONIBLE" });
    assert.deepEqual(firstPage.body.equipment.map((item) => item._id), ["e2"]);
    assert.equal(firstPage.body.hasMore, true);
    assert.equal(firstPage.body.nextSkip, 1);
    assert.deepEqual(firstPage.body.counts, { ARRENDADO: 1, DISPONIBLE: 2, EXTRAVIADO: 1 });
    assert.equal(queries[1].$and.length, 2);
    const lastPage = await route.GET({ url: "http://localhost/api/equipment?limit=1&skip=1&statuses=DISPONIBLE" });
    assert.deepEqual(lastPage.body.equipment.map((item) => item._id), ["e3"]);
    assert.equal(lastPage.body.hasMore, false);
    const rented = await route.GET({ url: "http://localhost/api/equipment?limit=10&statuses=ARRENDADO,EXTRAVIADO" });
    assert.deepEqual(rented.body.equipment.map((item) => item._id), ["e1", "e4"]);
});
test("el modal envía los lotes con la dueña seleccionada e informa el resultado", async (t) => {
    const state = [];
    let index = 0;
    let invalidated = 0;
    const requests = [];
    const fakeReact = {
        useState(initial) {
            const current = index++;
            if (!(current in state)) state[current] = initial;
            return [state[current], (value) => { state[current] = value; }];
        },
    };
    const rows = [{ sheet: 1, row: 2 }];
    t.mock.method(globalThis, "fetch", async (_url, options) => {
        requests.push(JSON.parse(options.body));
        return { ok: true, json: async () => ({ results: [{ sheet: 1, row: 2, action: "creado" }] }) };
    });
    const { default: Modal } = loadRoute("app/components/panel/EquipmentImportModal.tsx", {
        react: fakeReact,
        "@tanstack/react-query": { useQueryClient: () => ({ invalidateQueries: async () => { invalidated++; } }) },
        "@/lib/equipmentImport": { parseEquipmentWorkbook: () => ({ rows, issues: [], warnings: [] }) },
    });
    const render = () => {
        index = 0;
        const elements = [];
        const visit = (value) => {
            if (Array.isArray(value)) return value.forEach(visit);
            if (!value || typeof value !== "object" || !value.props) return;
            elements.push(value);
            visit(value.props.children);
        };
        visit(Modal({ owners: [{ _id: "empresa", name: "Empresa" }], onClose() {} }));
        return elements;
    };
    render().find((element) => element.type === "select").props.onChange({ target: { value: "empresa" } });
    render().find((element) => element.type === "input").props.onChange({ target: { files: [{ name: "equipos.xlsx", size: 10, arrayBuffer: async () => new ArrayBuffer(0) }], value: "equipos.xlsx" } });
    await new Promise(setImmediate);
    render().find((element) => element.type === "button" && element.props.children === "Importar").props.onClick();
    await new Promise(setImmediate);
    assert.deepEqual(requests[0], { storageOwnerId: "empresa", rows });
    assert.equal(invalidated, 1);
    assert.ok(render().some((element) => element.props.role === "status" && Array.isArray(element.props.children) && element.props.children[0].props.children.includes(1)));
});

test("importación permite equipos sin serie y omite series existentes sin modificarlos", async () => {
    const nexxus = "6b1acc8ea50a44873b629c03";
    const jp = "6717e7be5a05511206f75d5c";
    const other = "aaaaaaaaaaaaaaaaaaaaaaaa";
    const owners = [{ _id: nexxus, name: "NexxusIngeniería" }, { _id: jp, name: "JPElectric" }];
    const clients = [];
    const equipment = [];
    const session = { withTransaction: async (fn) => fn(), endSession: async () => {} };
    const mongoose = require("mongoose");
    const clientModel = {
        find(filter) {
            if (filter._id) return { lean: async () => owners.filter((owner) => filter._id.$in.includes(owner._id)) };
            return { collation: () => ({ limit: () => ({ session: async () => clients.filter((client) => client.name.toLowerCase() === filter.name.toLowerCase()).slice(0, 2) }) }) };
        },
        create: async ([fields]) => { const client = { _id: `client-${clients.length + 1}`, ...fields }; clients.push(client); return [client]; },
    };
    const equipmentModel = {
        find(filter) {
            const regex = new RegExp(filter.serialNumber.$regex, filter.serialNumber.$options);
            return { limit: () => ({ session: async () => equipment.filter((item) => regex.test(item.serialNumber) && item.ownerIds.some((owner) => filter.ownerIds.$in.includes(String(owner)))).slice(0, 2) }) };
        },
        create: async ([fields]) => {
            const item = { ...fields, set(update) { Object.assign(this, update); }, async save() {} };
            equipment.push(item);
            return [item];
        },
    };
    const route = loadRoute("app/api/equipment/import/route.js", {
        mongoose: { ...mongoose, startSession: async () => session },
        "next/server": { NextResponse: response },
        "@/lib/holdingAccess": { holdingAccess: async () => ({ enterpriseIds: [nexxus, jp] }) },
        "@/lib/equipmentStatus": equipmentStatusModule,
        "@/lib/equipmentSerial": equipmentSerialModule,
        "@/models/client": clientModel,
        "@/models/equipment": equipmentModel,
    });
    const row = (changes = {}) => ({
        sheet: 1, row: 2, brand: "Equipo", model: "M1", serialNumber: "A1", provider: "NEXXUS",
        client: "Cliente Uno", certificateUrl: "https://example.com/cert",
        certifiedAt: "2024-01-01", expiresAt: "2001-01-01", price: 100, priceWithVat: 119, subleased: false, ...changes,
    });
    const post = (rows, storageOwnerId = jp) => route.POST({ text: async () => JSON.stringify({ storageOwnerId, rows }) });
    assert.equal((await post([row()], other)).status, 403);
    let responseValue = await post([row()]);
    assert.equal(responseValue.body.results[0].action, "creado");
    assert.equal(equipment[0].status, "VENCIDO");
    assert.equal(equipment[0].renterId, clients[0]._id);
    assert.deepEqual(equipment[0].ownerIds, [nexxus]);
    responseValue = await post([row({ sheet: 3, provider: "", client: "CALIBRACION", expiresAt: null, certificateUrl: "", price: null })]);
    assert.match(responseValue.body.results[0].message, /serie ya registrado/);
    assert.equal(equipment[0].status, "VENCIDO");
    assert.equal(equipment[0].price, 100);
    assert.equal(equipment[0].certificateUrl, "https://example.com/cert");
    assert.deepEqual(equipment[0].ownerIds, [nexxus]);
    responseValue = await post([
        row({ row: 3, serialNumber: "A2", sheet: 2, provider: "Nexxus" }),
        row({ row: 4, serialNumber: "A3", sheet: 3, provider: "", client: "Cliente Dos", expiresAt: "2099-01-01" }),
        row({ row: 5, serialNumber: "", price: null, priceWithVat: null }),
        row({ row: 6, serialNumber: "------", subleased: true }),
    ]);
    assert.match(responseValue.body.results[0].message, /EMPRESA/);
    assert.equal(responseValue.body.results[1].action, "creado");
    assert.equal(responseValue.body.results[2].action, "creado");
    assert.equal(responseValue.body.results[3].action, "creado");
    assert.equal(equipment[1].status, "ARRENDADO");
    assert.equal(equipment[1].renterId, clients[1]._id);
    assert.deepEqual(equipment[1].ownerIds, [jp]);
    assert.equal(equipment[2].serialNumber, "");
    assert.equal(equipment[2].price, 0);
    assert.equal(equipment[2].priceWithVat, 0);
    assert.equal(equipment[3].serialNumber, "");
    assert.equal(equipment[3].subleased, true);
    responseValue = await post([row({
        row: 8, serialNumber: "J1", sheet: 2, provider: "J&P ELECTRIC", client: "EXTRAVIADO",
        worksite: "423", rentedAt: "2025-11-10", certificateName: "certificado.pdf",
        certificateIndicator: "SIN_CALIBRACION", calibrationIndicator: "SIN_CALIBRACION",
        expiryIndicator: "NO_APLICA", certifiedAt: null, expiresAt: null,
    })]);
    assert.equal(responseValue.body.results[0].action, "creado");
    assert.equal(equipment[4].status, "EXTRAVIADO");
    assert.equal(equipment[4].renterId, null);
    assert.equal(equipment[4].worksite, "423");
    assert.equal(equipment[4].rentedAt.toISOString().slice(0, 10), "2025-11-10");
    assert.equal(equipment[4].certificateName, "certificado.pdf");
    assert.equal(equipment[4].expiryIndicator, "NO_APLICA");
    assert.equal(clients.some((client) => client.name === "EXTRAVIADO"), false);
    responseValue = await post([row({
        row: 9, serialNumber: "A4", sheet: 3, provider: "", client: "", location: "BODEGA MACUL",
        certifiedAt: null, expiresAt: null, calibrationIndicator: "SIN_CALIBRACION", expiryIndicator: "NO_APLICA",
        subleased: null, subleaseIndicator: "NO_APLICA",
    })]);
    assert.equal(responseValue.body.results[0].action, "creado");
    assert.equal(equipment[5].location, "BODEGA MACUL");
    assert.equal(equipment[5].expiryIndicator, "NO_APLICA");
    assert.equal(equipment[5].subleaseIndicator, "NO_APLICA");
    responseValue = await post([row({ row: 12, serialNumber: null, client: "", expiresAt: "2099-01-01" })]);
    assert.equal(responseValue.body.results[0].action, "creado");
    assert.equal(equipment[6].serialNumber, "");
    assert.equal(equipment[6].status, "ARRENDADO");
    assert.equal(equipment[6].renterId, null);
    assert.equal(equipment[6].rentedWithoutClient, true);
    responseValue = await post([row({ row: 13, serialNumber: "", brand: "", model: null })]);
    assert.equal(responseValue.body.results[0].action, "creado");
    assert.equal(equipment[7].brand, "");
    assert.equal(equipment[7].model, "");
    responseValue = await post([row({ row: 7, serialNumber: "A3" })]);
    assert.match(responseValue.body.results[0].message, /serie ya registrado/);
    equipment[0].ownerIds.push(other);
    responseValue = await post([row()]);
    assert.match(responseValue.body.results[0].message, /serie ya registrado/);
    assert.equal(equipment.length, 8);
});

test("el esquema de equipos acepta identificación sin datos", () => {
    const Equipment = loadRoute("models/equipment.ts", {}).default;
    const equipment = new Equipment({ brand: "", model: "", serialNumber: "", status: "DISPONIBLE", ownerIds: ["aaaaaaaaaaaaaaaaaaaaaaaa"] });
    assert.equal(equipment.validateSync(), undefined);
});

test("los precios priorizan el historial del cliente y usan la lista general como respaldo", async () => {
    const equipmentId = "aaaaaaaaaaaaaaaaaaaaaaaa";
    const contractId = "bbbbbbbbbbbbbbbbbbbbbbbb";
    let clientPrice = { price: 45 };
    let generalPrice = { price: 30 };
    const keys = [];
    const query = (value) => ({ sort: () => lean(value) });
    const route = loadRoute("app/api/contracts/[id]/details/route.js", {
        "next/server": { NextResponse: response },
        "@/lib/holdingAccess": { holdingContractAccess: async () => ({
            enterpriseId: "empresa", enterpriseIds: ["empresa"],
            contract: { clientId: "cliente", currency: "CLP" },
        }) },
        "@/models/contract": {},
        "@/models/contractDetail": {},
        "@/models/equipment": { exists: async () => true },
        "@/models/equipmentPrice": { findOne: (key) => { keys.push(key); return lean(generalPrice); } },
        "@/models/clientEquipmentPrice": { findOne: (key) => { keys.push(key); return query(clientPrice); } },
    });
    const request = () => ({ url: `http://localhost/api/contracts/${contractId}/details?equipmentId=${equipmentId}&service=calibraci%C3%B3n` });
    const context = { params: Promise.resolve({ id: contractId }) };
    assert.equal((await route.GET(request(), context)).body.price, 45);
    assert.equal(keys[0].service, "CALIBRACIÓN");
    assert.equal(keys[0].clientId, "cliente");
    assert.equal(keys[1].enterpriseId, "empresa");
    clientPrice = null;
    assert.equal((await route.GET(request(), context)).body.price, 30);
    generalPrice = null;
    assert.equal((await route.GET(request(), context)).body.price, null);
});

test("guardar detalle registra precio general e historial y recalcula el importe en una transacción", async () => {
    const equipmentId = "aaaaaaaaaaaaaaaaaaaaaaaa";
    const contractId = "bbbbbbbbbbbbbbbbbbbbbbbb";
    const history = [];
    const prices = [];
    const totals = [];
    let validEquipment = true;
    let transactionCount = 0;
    const session = { withTransaction: async (callback) => { transactionCount++; await callback(); }, endSession: async () => {} };
    const mongoose = require("mongoose");
    const route = loadRoute("app/api/contracts/[id]/details/route.js", {
        "mongoose": { ...mongoose, startSession: async () => session },
        "next/server": { NextResponse: response },
        "@/lib/holdingAccess": { holdingContractAccess: async () => ({
            enterpriseId: "empresa", enterpriseIds: ["empresa"],
            contract: { clientId: "cliente", vendorId: "vendedor", currency: "CLP", contractType: "SERVICIO" },
        }) },
        "@/models/contract": { updateOne: async (filter, update) => { totals.push({ filter, update }); return { matchedCount: 1 }; } },
        "@/models/contractDetail": {
            create: async (values) => [{ ...values[0], _id: "detalle" }],
            aggregate: () => ({ session: async () => [{ total: 130 }] }),
        },
        "@/models/equipment": { exists: async () => validEquipment },
        "@/models/equipmentPrice": { updateOne: async (key, update, options) => prices.push({ key, update, options }) },
        "@/models/clientEquipmentPrice": { create: async (values, options) => history.push({ values, options }) },
    });
    const context = { params: Promise.resolve({ id: contractId }) };
    const request = (price) => ({ json: async () => ({ equipmentId, service: "Calibración", price }) });
    assert.equal((await route.POST(request(-1), context)).status, 400);
    validEquipment = false;
    assert.equal((await route.POST(request(80), context)).status, 404);
    validEquipment = true;
    assert.equal((await route.POST(request(80), context)).status, 200);
    assert.equal(transactionCount, 1);
    assert.equal(prices[0].key.service, "CALIBRACIÓN");
    assert.equal(prices[0].update.$set.price, 80);
    assert.equal(prices[0].options.session, session);
    assert.equal(history[0].values[0].clientId, "cliente");
    assert.equal(history[0].values[0].detailId, "detalle");
    assert.equal(history[0].options.session, session);
    assert.equal(totals[0].update.$set.netAmount, 130);
    assert.equal(totals[0].update.$set.equipmentDetailsManaged, true);
});

test("los equipos requieren al menos una empresa dueña del holding", async () => {
    const own = "aaaaaaaaaaaaaaaaaaaaaaaa";
    const foreign = "bbbbbbbbbbbbbbbbbbbbbbbb";
    const saved = [];
    const route = loadRoute("app/api/equipment/route.js", {
        "next/server": { NextResponse: response },
        "@/lib/holdingAccess": { holdingAccess: async () => ({ enterpriseIds: [own] }) },
        "@/lib/equipmentStatus": equipmentStatusModule,
        "@/models/client": {},
        "@/models/equipment": { create: async (value) => { saved.push(value); return value; } },
    });
    const payload = { brand: "Marca", model: "Modelo", serialNumber: "123", status: "Activo", certificateUrl: "", ownerIds: [] };
    const request = (ownerIds) => ({ json: async () => ({ ...payload, ownerIds }) });
    assert.equal((await route.POST(request([]))).status, 400);
    assert.equal((await route.POST(request([own, foreign]))).status, 400);
    assert.equal((await route.POST(request([own]))).status, 200);
    assert.deepEqual(saved[0].ownerIds, [own]);
    assert.equal((await route.POST({ json: async () => ({ ...payload, serialNumber: "", ownerIds: [own] }) })).status, 200);
    assert.equal(saved[1].serialNumber, "");
});

test("el panel permanece montado y oculto durante la selección de equipos", () => {
    const state = [];
    let index = 0;
    let path = "/mainPanel";
    const fakeReact = {
        useState(initial) {
            const current = index++;
            if (!(current in state)) state[current] = typeof initial === "function" ? initial() : initial;
            return [state[current], (value) => { state[current] = typeof value === "function" ? value(state[current]) : value; }];
        },
        useRef(initial) {
            const current = index++;
            if (!(current in state)) state[current] = { current: initial };
            return state[current];
        },
        useEffect(effect) { effect(); },
        useCallback(callback) { return callback; },
    };
    const HomePanel = () => null;
    const Provider = () => null;
    const { default: PanelWorkspace } = loadRoute("app/components/panel/PanelWorkspace.tsx", {
        react: fakeReact,
        "next/navigation": { usePathname: () => path, useRouter: () => ({ push: (next) => { path = next; } }) },
        "next-auth/react": { useSession: () => ({ data: { user: { id: "usuario" } } }) },
        "../HomePanel": HomePanel,
        "./WorkspaceContext": { WorkspaceContext: { Provider } },
    });
    const render = () => { index = 0; return PanelWorkspace({ children: "ruta" }); };
    let tree = render();
    const panel = tree.props.children[0];
    assert.equal(panel.props.hidden, false);
    assert.equal(panel.props.children.type, HomePanel);
    tree.props.value.openEquipmentPicker();
    assert.equal(path, "/equipos");
    tree = render();
    assert.equal(tree.props.children[0].key, panel.key);
    assert.equal(tree.props.children[0].props.hidden, true);
    assert.equal(tree.props.children[0].props.children.type, HomePanel);
    assert.equal(tree.props.value.pickingEquipment, true);
    tree.props.value.returnFromEquipment("equipo-1");
    tree = render();
    assert.equal(path, "/mainPanel");
    assert.equal(tree.props.children[0].key, panel.key);
    assert.equal(tree.props.children[0].props.hidden, false);
    assert.equal(tree.props.value.equipmentSelection.id, "equipo-1");
});

test("el listado de equipos permite buscar, editar y crear antes de volver al contrato", async (t) => {
    const state = [];
    let index = 0;
    const selected = [];
    const equipment = { _id: "eq-1", brand: "Marca", model: "Modelo", serialNumber: "SER-123", status: "Activo", manufacturedAt: null, lastCertifiedAt: null, certificateUrl: "", ownerIds: ["empresa"] };
    const fakeReact = {
        useState(initial) {
            const current = index++;
            if (!(current in state)) state[current] = typeof initial === "function" ? initial() : initial;
            return [state[current], (value) => { state[current] = typeof value === "function" ? value(state[current]) : value; }];
        },
        useRef(initial) { const current = index++; if (!(current in state)) state[current] = { current: initial }; return state[current]; },
        useMemo(factory) { return factory(); },
        useEffect(effect) { effect(); },
    };
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const requests = [];
    t.mock.method(globalThis, "fetch", async (_url, options) => {
        requests.push(JSON.parse(options.body));
        return { ok: true, json: async () => ({ equipment: { ...equipment, _id: "eq-nuevo" } }) };
    });
    const { default: EquipmentPage } = loadRoute("app/(private)/equipos/page.tsx", {
        react: fakeReact,
        "@/lib/equipmentSearch": equipmentSearchModule,
        "@/app/components/panel/EquipmentImportModal": { default: () => null },
        "@/app/components/panel/WorkspaceContext": { usePanelWorkspace: () => ({ pickingEquipment: true, returnFromEquipment: (id) => selected.push(id) }) },
        "@tanstack/react-query": {
            keepPreviousData: {},
            useInfiniteQuery: ({ queryKey }) => ({
                data: { pages: [{ equipment: equipmentSearchModule.matchesEquipment(equipment, queryKey[1]) ? [equipment] : [], owners: [{ _id: "empresa", name: "Empresa" }], renters: [], hasMore: false, nextSkip: 1, counts: { DISPONIBLE: 1 } }] },
                hasNextPage: false,
            }),
            useQueryClient: () => ({ invalidateQueries: async () => {} }),
        },
    });
    const render = () => {
        index = 0;
        EquipmentPage();
        t.mock.timers.tick(300);
        index = 0;
        const elements = [];
        const visit = (value) => {
            if (Array.isArray(value)) return value.forEach(visit);
            if (!value || typeof value !== "object" || !value.props) return;
            elements.push(value);
            visit(value.props.children);
        };
        visit(EquipmentPage());
        return elements;
    };
    let elements = render();
    assert.ok(!elements.some((element) => element.type === "form"));
    elements.find((element) => element.type === "input").props.onChange({ target: { value: "123" } });
    assert.ok(render().some((element) => element.type === "li"));
    render().find((element) => element.type === "input").props.onChange({ target: { value: "sin coincidencia" } });
    assert.ok(!render().some((element) => element.type === "li"));
    render().find((element) => element.type === "input").props.onChange({ target: { value: "" } });
    render().find((element) => element.type === "button" && element.props["aria-label"] === "Volver al panel").props.onClick();
    assert.deepEqual(selected, [undefined]);
    render().find((element) => element.type === "button" && element.props["aria-label"] === "Ver / editar").props.onClick();
    assert.ok(render().some((element) => element.type === "form"));
    render().find((element) => element.type === "button" && element.props.children === "Volver al listado").props.onClick();
    render().find((element) => element.type === "button" && element.props.children === "+ Nuevo equipo").props.onClick();
    for (const [inputIndex, value] of [[0, "Nueva"], [1, "M1"], [2, "S1"], [3, "Activo"]]) {
        render().filter((element) => element.type === "input")[inputIndex].props.onChange({ target: { value } });
    }
    render().find((element) => element.type === "input" && element.props.type === "checkbox").props.onChange({ target: { checked: true } });
    render().find((element) => element.type === "form").props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
    assert.equal(requests[0].serialNumber, "S1");
    assert.deepEqual(selected, [undefined, "eq-nuevo"]);
});

test("el detalle busca equipos y conserva el servicio al recibir una selección", async (t) => {
    const state = [];
    const deps = [];
    let effects = [];
    let index = 0;
    let selection = null;
    let opened = false;
    const items = [
        { _id: "e1", brand: "Marca", model: "Modelo", serialNumber: "XYZ-12" },
        { _id: "e2", brand: "Otra", model: "Modelo", serialNumber: "ABC-34" },
    ];
    const fakeReact = {
        useState(initial) {
            const current = index++;
            if (!(current in state)) state[current] = typeof initial === "function" ? initial() : initial;
            return [state[current], (value) => { state[current] = typeof value === "function" ? value(state[current]) : value; }];
        },
        useEffect(effect, nextDeps) {
            const current = index++;
            if (!deps[current] || nextDeps.some((value, i) => value !== deps[current][i])) {
                deps[current] = nextDeps;
                effects.push(effect);
            }
        },
    };
    t.mock.method(globalThis, "fetch", async () => ({ ok: true, json: async () => ({ price: 250 }) }));
    const Autocomplete = () => null;
    const clearSelection = () => { selection = null; };
    const { default: ContractDetails } = loadRoute("app/components/panel/ContractDetails.tsx", {
        react: fakeReact,
        "@/lib/equipmentSearch": equipmentSearchModule,
        "../Autocomplete": Autocomplete,
        "./WorkspaceContext": { usePanelWorkspace: () => ({ equipmentSelection: selection, clearEquipmentSelection: clearSelection, openEquipmentPicker: () => { opened = true; } }) },
        "@tanstack/react-query": {
            useQuery: ({ queryKey }) => ({ data: queryKey[0] === "equipment" ? { equipment: items } : { details: [] } }),
            useQueryClient: () => ({ invalidateQueries: async () => {} }),
        },
    });
    const render = () => {
        index = 0;
        effects = [];
        const elements = [];
        const visit = (value) => {
            if (Array.isArray(value)) return value.forEach(visit);
            if (!value || typeof value !== "object" || !value.props) return;
            elements.push(value);
            visit(value.props.children);
        };
        visit(ContractDetails({ contractId: "contrato", contractType: "SERVICIO", currency: "CLP" }));
        effects.forEach((effect) => effect());
        return elements;
    };
    render().find((element) => element.type === "button" && element.props.children === "Agregar detalle").props.onClick();
    let elements = render();
    const autocomplete = elements.find((element) => element.type === Autocomplete);
    assert.deepEqual(await autocomplete.props.search("xyz"), [items[0]]);
    assert.deepEqual(await autocomplete.props.search("marca 12"), [items[0]]);
    assert.deepEqual(await autocomplete.props.search("módeló abc"), [items[1]]);
    elements.find((element) => element.type === "input" && element.props.type !== "number").props.onChange({ target: { value: "Calibración" } });
    elements = render();
    elements.find((element) => element.type === "button" && element.props.children === "+ Nuevo equipo").props.onClick();
    assert.equal(opened, true);
    selection = { id: "e2" };
    render();
    render();
    await new Promise(setImmediate);
    elements = render();
    assert.equal(elements.find((element) => element.type === Autocomplete).props.value._id, "e2");
    assert.equal(elements.find((element) => element.type === "input" && element.props.type !== "number").props.value, "Calibración");
    assert.equal(elements.find((element) => element.type === "input" && element.props.type === "number").props.value, "250");
});

test("el rol 2 agrupa contratos por empresa del vendedor y cliente, sin mezclar holdings", async () => {
    const session = { current: { user: { id: "user-1", role: 2, name: "Ana" } } };
    const env = setup(session);
    const first = await env.post(request("Primero"));
    const second = await env.post(request("Segundo"));
    assert.equal(first.status, 200);
    assert.deepEqual(env.holdings[0].enterpriseIds.map(String), ["client-1", "client-2"]);
    session.current = { user: { id: "user-2", role: 2, name: "Luis" } };
    const empty = await env.dashboard(dashboardRequest());
    assert.deepEqual(empty.body.clients, []);
    await env.post(request("Otro"));

    const related = await env.addClient({ name: "Cliente común", orderDocumentType: "HES" });
    const unrelated = await env.addClient({ name: "Cliente ajeno" });
    const vendor1 = { _id: id("vendor-1"), clientId: env.clients[0]._id };
    const vendor2 = { _id: id("vendor-2"), clientId: env.clients[1]._id };
    const vendor3 = { _id: id("vendor-3"), clientId: env.clients[2]._id };
    const vendor4 = { _id: id("vendor-4"), clientId: env.clients[0]._id };
    env.users.set("vendor-1", vendor1);
    env.users.set("vendor-2", vendor2);
    env.users.set("vendor-3", vendor3);
    env.users.set("vendor-4", vendor4);
    for (const [contractId, client, vendor] of [
        ["contract-1", related, vendor1],
        ["contract-2", related, vendor2],
        ["contract-3", unrelated, vendor3],
        ["contract-4", related, vendor3],
        ["contract-5", related, vendor4],
    ]) {
        env.contracts.push({
            _id: id(contractId),
            clientId: client._id,
            vendorId: vendor._id,
            title: contractId,
            status: 1,
            netAmount: 100,
            balance: 50,
            ...(contractId === "contract-1" ? { contractType: "VENTA", purchaseOrderUrl: "/uploads/test.pdf", purchaseOrderName: "orden.pdf" } : {}),
        });
    }

    session.current = { user: { id: "user-1", role: 2, name: "Ana" } };
    const result = await env.dashboard(dashboardRequest());
    assert.deepEqual(result.body.clients.map((client) => client.name), ["Primero", "Segundo"]);
    assert.equal(result.body.central.name, "Ana");
    assert.equal(result.body.central.logo, "/profiles/ana.png");
    assert.equal(result.body.viewerRole, 2);
    const [firstEnterprise, secondEnterprise] = result.body.clients;
    assert.deepEqual(firstEnterprise.contracts, []);
    assert.equal(firstEnterprise.enterpriseContractCount, 2);
    assert.equal(secondEnterprise.enterpriseContractCount, 1);
    assert.deepEqual(firstEnterprise.relatedClients.map((client) => client.name), ["Cliente común"]);
    assert.deepEqual(firstEnterprise.relatedClients[0].contracts.map((contract) => contract.id), ["contract-1", "contract-5"]);
    assert.deepEqual(secondEnterprise.relatedClients[0].contracts.map((contract) => contract.id), ["contract-2"]);
    assert.notEqual(firstEnterprise.relatedClients[0].nodeId, secondEnterprise.relatedClients[0].nodeId);
    assert.equal(firstEnterprise.relatedClients[0].parentEnterpriseId, "client-1");
    assert.equal(firstEnterprise.relatedClients[0].contracts[0].notifications[0].type, "payment");
    assert.equal(firstEnterprise.relatedClients[0].contracts[0].contractType, "VENTA");
    assert.equal(firstEnterprise.relatedClients[0].contracts[0].orderDocumentType, "HES");
    assert.equal(secondEnterprise.relatedClients[0].contracts[0].orderDocumentType, "HES");
    assert.equal(firstEnterprise.relatedClients[0].contracts[0].purchaseOrderUrl, "/uploads/test.pdf");
    assert.equal(firstEnterprise.relatedClients[0].contracts[0].purchaseOrderName, "orden.pdf");
    assert.equal(firstEnterprise.relatedClients[0].contracts[0].dispatchGuideName, null);
    assert.equal(firstEnterprise.relatedClients[0].contracts[0].dispatchGuideUrl, null);
    assert.equal(firstEnterprise.relatedClients[0].contracts[1].contractType, null);
    assert.equal(second.body.clientId, "client-2");
    env.contracts[0].providerEnterpriseId = env.clients[0]._id;
    vendor1.clientId = env.clients[1]._id;
    const movedVendor = await env.dashboard(dashboardRequest());
    assert.deepEqual(movedVendor.body.clients[0].relatedClients[0].contracts.map((contract) => contract.id), ["contract-1", "contract-5"]);
    assert.deepEqual(movedVendor.body.clients[1].relatedClients[0].contracts.map((contract) => contract.id), ["contract-2"]);
    delete related.orderDocumentType;
    const legacy = await env.dashboard(dashboardRequest());
    assert.equal(legacy.body.clients[0].relatedClients[0].contracts[0].orderDocumentType, "OC");
});

test("el panel obtiene el avatar actualizado y admite usuarios sin avatar", async () => {
    const session = { current: { user: { id: "user-2", role: 2, name: "Luis" } } };
    const env = setup(session);
    assert.equal((await env.dashboard(dashboardRequest())).body.central.logo, "");
    env.users.set("user-2", { avatarImg: "https://example.com/avatar.png" });
    assert.equal(
        (await env.dashboard(dashboardRequest())).body.central.logo,
        "https://example.com/avatar.png"
    );
    env.users.delete("user-2");
    assert.equal((await env.dashboard(dashboardRequest())).status, 401);
});

test("el avatar admite rutas locales y URL web, pero no protocolos inseguros", () => {
    const { getAvatarImageSrc } = loadRoute("lib/clientImage.ts", {});
    assert.equal(getAvatarImageSrc("./profiles/ana.png"), "/profiles/ana.png");
    assert.equal(getAvatarImageSrc("https://example.com/avatar.png"), "https://example.com/avatar.png");
    assert.equal(getAvatarImageSrc("javascript:alert(1)"), "");
    assert.equal(getAvatarImageSrc(null), "");
});

test("el rol 1 conserva la lista global y no crea holdings", async () => {
    const session = { current: { user: { id: "admin", role: 1, name: "Admin" } } };
    const env = setup(session);
    await env.post(request("Cliente"));
    await env.post(request("yGa"));
    env.contracts.push({
        _id: id("legacy-contract"),
        clientId: env.clients[0]._id,
        title: "Contrato anterior",
        status: 1,
        netAmount: 100,
    });
    const result = await env.dashboard(dashboardRequest());
    assert.deepEqual(env.holdings, []);
    assert.deepEqual(result.body.clients.map((client) => client.name), ["Cliente"]);
    assert.equal(result.body.central.logo, "/clientes/yga-neon.png");
    assert.equal(result.body.clients[0].contracts[0].id, "legacy-contract");
});

test("el panel combina holdings del usuario y respeta los clientes archivados", async () => {
    const session = { current: { user: { id: "user-1", role: 2, name: "Ana" } } };
    const env = setup(session);
    await env.post(request("Activo"));
    await env.post(request("Archivado"));
    env.clients[1].preferences = { archived: true };
    env.holdings.push({
        userId: "user-1",
        enterpriseIds: [env.clients[1]._id],
    });
    env.holdings[0].enterpriseIds.pop();

    const active = await env.dashboard(dashboardRequest());
    const all = await env.dashboard(dashboardRequest(true));
    assert.deepEqual(active.body.clients.map((client) => client.name), ["Activo"]);
    assert.deepEqual(all.body.clients.map((client) => client.name), ["Activo", "Archivado"]);
});

test("los clientes relacionados archivados solo aparecen al incluir archivados", async () => {
    const env = setup({ current: { user: { id: "user-1", role: 2, name: "Ana" } } });
    await env.post(request("Empresa"));
    const customer = await env.addClient({ name: "Cliente", preferences: { archived: true } });
    const vendor = { _id: id("vendor"), clientId: env.clients[0]._id };
    env.users.set("vendor", vendor);
    env.contracts.push({
        _id: id("contract"),
        clientId: customer._id,
        vendorId: vendor._id,
        title: "Contrato",
        status: 1,
        netAmount: 100,
    });
    const active = await env.dashboard(dashboardRequest());
    const all = await env.dashboard(dashboardRequest(true));
    assert.deepEqual(active.body.clients[0].relatedClients, []);
    assert.equal(active.body.clients[0].enterpriseContractCount, 1);
    assert.equal(all.body.clients[0].enterpriseContractCount, 1);
    assert.equal(all.body.clients[0].relatedClients[0].name, "Cliente");
});

test("al crear un contrato contextual el vendedor debe pertenecer a la empresa del holding", async () => {
    const enterpriseId = "aaaaaaaaaaaaaaaaaaaaaaaa";
    const vendorId = "bbbbbbbbbbbbbbbbbbbbbbbb";
    const saved = [];
    let session = { user: { id: "user-1", role: 2 } };
    let holdingExists = true;
    let vendorExists = true;
    class Contract {
        constructor(body) { Object.assign(this, body); }
        static async countDocuments() { return 0; }
        async save() { saved.push(this); }
    }
    const { POST } = loadRoute("app/api/contracts/route.js", {
        "next/server": { NextResponse: response },
        "mongoose": { isValidObjectId: (value) => /^[a-f0-9]{24}$/.test(value ?? "") },
        "@/lib/mongodb": { connectMongoDB: async () => {} },
        "@/models/contract": Contract,
        "@/models/client": {},
        "@/models/user": { findById: (value) => {
            assert.equal(value, vendorId);
            return lean(vendorExists ? { clientId: enterpriseId } : null);
        } },
        "@/models/holdings": { exists: async (filter) => {
            assert.deepEqual(filter, { userId: "user-1", enterpriseIds: enterpriseId });
            return holdingExists;
        } },
        "@/app/utils/auth": { auth: async () => session },
        "@/app/utils/constants": constants,
        "@/lib/contractProfitability": { calculateContractProfitability: () => null },
    });
    const req = () => ({ json: async () => ({ enterpriseId, vendorId, title: "Contrato", contractType: "VENTA" }) });
    session = null;
    assert.equal((await POST(req())).status, 401);
    session = { user: { id: "user-1", role: 2 } };
    vendorExists = false;
    assert.equal((await POST(req())).status, 403);
    vendorExists = true;
    holdingExists = false;
    assert.equal((await POST(req())).status, 403);
    assert.equal((await POST({
        json: async () => ({ vendorId, title: "Contrato", contractType: "VENTA" }),
    })).status, 403);
    holdingExists = true;
    assert.equal((await POST(req())).status, 200);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].vendorId, vendorId);
    assert.equal(saved[0].enterpriseId, undefined);
    session = { user: { id: "admin", role: 1 } };
    assert.equal((await POST({
        json: async () => ({ title: "Contrato anterior", contractType: "SERVICIO" }),
    })).status, 200);
});

test("la administración lista y edita solo contratos de vendedores de la empresa autorizada", async () => {
    const company = "aaaaaaaaaaaaaaaaaaaaaaaa";
    const otherCompany = "bbbbbbbbbbbbbbbbbbbbbbbb";
    const vendor = "111111111111111111111111";
    const otherVendor = "222222222222222222222222";
    const customer = "333333333333333333333333";
    const contract = "444444444444444444444444";
    const otherContract = "555555555555555555555555";
    let session = { user: { id: "888888888888888888888888", role: 2 } };
    const updates = [];
    const createdClients = [];
    const deletedClients = [];
    const records = [
        { _id: contract, identifier: 1, clientId: customer, vendorId: vendor, title: "Propio", status: 1, currency: "CLP", netAmount: 100, termsOfPayment: "30 días" },
        { _id: otherContract, identifier: 2, clientId: customer, vendorId: otherVendor, title: "Ajeno", status: 1, currency: "CLP", netAmount: 100, termsOfPayment: "30 días" },
    ];
    const vendors = [
        { _id: vendor, clientId: company, name: "Vendedor", role: 2 },
        { _id: otherVendor, clientId: otherCompany, name: "Otro vendedor", role: 2 },
        { _id: "777777777777777777777777", clientId: company, name: "Soporte", role: 3 },
    ];
    const { GET, POST, PUT } = loadRoute("app/api/holdings/enterprises/[id]/contracts/route.js", {
        "next/server": { NextResponse: response },
        "@/app/utils/auth": { auth: async () => session },
        "@/app/utils/constants": constants,
        "@/lib/mongodb": { connectMongoDB: async () => {} },
        "@/models/holdings": { exists: async (filter) =>         filter.userId === "888888888888888888888888" && filter.enterpriseIds === company },
                "@/models/user": {
                    find: (filter) => lean(vendors.filter((item) => item.clientId === filter.clientId)),
                    findById: () => lean({ _id: "888888888888888888888888", name: "Yo", role: 2 }),
                    updateOne: async (filter, update) => { updates.push([filter._id, update.$set.clientId]); },
                },
        "@/models/client": {
            find: () => lean([{ _id: customer, name: "Archivado", preferences: { archived: true } }]),
            exists: async (filter) => filter._id === customer,
            create: async (fields) => { createdClients.push(fields); return { _id: "999999999999999999999999" }; },
            deleteOne: async (filter) => { deletedClients.push(filter._id); },
        },
        "@/models/contract": {
            find: (filter) => lean(records.filter((item) => item.providerEnterpriseId
                ? item.providerEnterpriseId === filter.$or[0].providerEnterpriseId
                : filter.$or[1].vendorId.$in.includes(item.vendorId))),
            findOne: (filter) => lean(records.find((item) => item._id === filter._id && (item.providerEnterpriseId
                ? item.providerEnterpriseId === filter.$or[0].providerEnterpriseId
                : filter.$or[1].vendorId.$in.includes(item.vendorId))) ?? null),
            countDocuments: async () => records.length,
            create: async (fields) => {
                const item = { ...fields, _id: "666666666666666666666666" };
                records.push(item);
                return item;
            },
            findOneAndUpdate: async (filter, update) => {
                const item = records.find((record) => record._id === filter._id && (record.providerEnterpriseId
                    ? record.providerEnterpriseId === filter.$or[0].providerEnterpriseId
                    : filter.$or[1].vendorId.$in.includes(record.vendorId)));
                if (!item) return null;
                Object.assign(item, update.$set);
                return item;
            },
        },
    });
    const context = (idValue) => ({ params: Promise.resolve({ id: idValue }) });
    const body = {
        contractId: contract, clientId: customer, vendorId: vendor, title: "Editado",
        contractType: "ARRIENDO",
        status: 2, currency: "USD", netAmount: 250, termsOfPayment: "60 días",
    };
    const request = (value) => ({ json: async () => value });
    const listed = await GET({}, context(company));
    assert.deepEqual(listed.body.contracts.map((item) => item.id), [contract]);
    assert.equal(listed.body.clients[0].archived, true);
    assert.equal(listed.body.currentUserId, "888888888888888888888888");
    assert.deepEqual(listed.body.vendors.find((item) => item.id === "888888888888888888888888"), { id: "888888888888888888888888", name: "Yo", eligible: true });
    assert.equal((await GET({}, context(otherCompany))).status, 403);
    assert.equal((await POST(request({ ...body, vendorId: otherVendor }), context(company))).status, 400);
    assert.equal((await POST(request({ ...body, contractId: otherContract }), context(company))).status, 404);
    assert.equal((await POST(request({ ...body, netAmount: -1 }), context(company))).status, 400);
    assert.equal((await POST(request({ ...body, contractType: "INVALIDO" }), context(company))).status, 400);
    assert.equal((await POST(request({ ...body, creatorId: otherVendor }), context(company))).status, 200);
    assert.equal(records[0].title, "Editado");
    assert.equal(records[0].contractType, "ARRIENDO");
    assert.equal(records[0].creatorId, undefined);
    assert.equal(records[1].title, "Ajeno");
    const updatedList = await GET({}, context(company));
    assert.equal(updatedList.body.contracts[0].netAmount, 250);
    assert.equal(updatedList.body.contracts[0].contractType, "ARRIENDO");
    assert.equal((await PUT(request({ ...body, vendorId: otherVendor }), context(company))).status, 400);
    assert.equal((await PUT(request({ ...body, vendorId: "777777777777777777777777" }), context(company))).status, 400);
    assert.deepEqual(listed.body.vendors.map((item) => [item.id, item.eligible]), [[vendor, true], ["777777777777777777777777", false], ["888888888888888888888888", true]]);
    assert.equal((await PUT(request({ ...body, clientId: otherContract }), context(company))).status, 400);
    assert.equal((await PUT(request(body), context(otherCompany))).status, 403);
    const created = await PUT(request({ ...body, creatorId: otherVendor }), context(company));
    assert.equal(created.status, 201);
    assert.equal(records[2].identifier, 3);
    assert.equal(records[2].creatorId, "888888888888888888888888");
    assert.equal(records[2].vendorId, vendor);
    assert.equal(records[2].contractType, "ARRIENDO");
    assert.equal((await GET({}, context(company))).body.contracts.find((item) => item.id === created.body.id).contractType, "ARRIENDO");
    assert.deepEqual((await GET({}, context(company))).body.contracts.map((item) => item.id), [contract, created.body.id]);
    assert.equal((await POST(request({ ...body, vendorId: "888888888888888888888888" }), context(company))).status, 400);
    assert.equal((await PUT(request({ ...body, vendorId: "888888888888888888888888" }), context(company))).status, 201);
    assert.deepEqual(updates, [["888888888888888888888888", company]]);
    const { clientId: _omitted, ...withoutClient } = body;
    const newClient = { name: " Cliente Nuevo ", identificationId: "76.123.456-7", imgLogo: "./clientes/logo-1.png", orderDocumentType: "EDP" };
    assert.equal((await PUT(request({ ...withoutClient, newClient: { ...newClient, imgLogo: "../secreto.png" } }), context(company))).status, 400);
    assert.equal((await PUT(request({ ...withoutClient, newClient: { ...newClient, imgLogo: "./clientes/../x.png" } }), context(company))).status, 400);
    assert.equal((await PUT(request({ ...withoutClient, newClient: { name: "  " } }), context(company))).status, 400);
    assert.equal((await PUT(request({ ...withoutClient, newClient: { ...newClient, orderDocumentType: "INVALIDO" } }), context(company))).status, 400);
    assert.equal((await POST(request({ ...withoutClient, newClient }), context(company))).status, 400);
    assert.equal(createdClients.length, 0);
    const withNew = await PUT(request({ ...withoutClient, newClient }), context(company));
    assert.equal(withNew.status, 201);
    assert.equal(withNew.body.clientId, "999999999999999999999999");
    assert.equal(createdClients[0].name, "Cliente Nuevo");
    assert.equal(createdClients[0].imgLogo, "./clientes/logo-1.png");
    assert.equal(createdClients[0].orderDocumentType, "EDP");
    assert.equal(records.at(-1).clientId, "999999999999999999999999");
    assert.deepEqual(deletedClients, []);
    assert.equal((await PUT(request({ ...withoutClient, newClient: { name: "Sin preferencia" } }), context(company))).status, 201);
    assert.equal(createdClients[1].orderDocumentType, "OC");
    session = null;
    assert.equal((await GET({}, context(company))).status, 401);
    assert.equal((await PUT(request(body), context(company))).status, 401);
    session = { user: { id: "holding-user", role: 1 } };
    assert.equal((await GET({}, context(company))).status, 403);
});

test("el esquema de Mongoose conserva el tipo al crear y actualizar un contrato", async () => {
    const mongoose = new (require("mongoose").Mongoose)();
    const { default: Contract } = loadRoute("models/contract.ts", { mongoose });
    let stored;
    Contract.collection.countDocuments = async () => 0;
    Contract.collection.insertOne = async (document) => {
        stored = { ...document };
        return { acknowledged: true, insertedId: document._id };
    };
    Contract.collection.findOneAndUpdate = async (_filter, update) => {
        Object.assign(stored, update.$set);
        return { ...stored };
    };
    Contract.collection.find = () => ({ toArray: async () => [{ ...stored }] });
    const overrides = {
        "next/server": { NextResponse: response },
        "mongoose": mongoose,
        "@/app/utils/auth": { auth: async () => ({ user: { id: "usuario", role: 1 } }) },
        "@/app/utils/constants": constants,
        "@/lib/mongodb": { connectMongoDB: async () => {} },
        "@/models/contract": Contract,
        "@/models/client": {},
        "@/models/user": {},
        "@/models/holdings": {},
        "@/lib/contractProfitability": { calculateContractProfitability: () => null },
    };
    const create = loadRoute("app/api/contracts/route.js", overrides).POST;
    const { POST: update, GET: get } = loadRoute("app/api/contracts/[id]/route.js", overrides);
    const createResult = await create({ json: async () => ({
        title: "Contrato",
        contractType: "VENTA",
        status: 0,
        currency: "CLP",
        netAmount: 100,
        termsOfPayment: "30 días",
    }) });
    assert.equal(createResult.status, 200);
    assert.equal(stored.contractType, "VENTA");
    const context = { params: Promise.resolve({ id: String(stored._id) }) };
    assert.equal((await get({}, context)).body.contract.contractType, "VENTA");
    assert.equal((await update({ json: async () => ({ contractType: "ARRIENDO" }) }, context)).status, 200);
    assert.equal((await get({}, context)).body.contract.contractType, "ARRIENDO");
    assert.equal((await update({ json: async () => ({ contractType: "OTRO" }) }, context)).status, 400);
    assert.equal(stored.contractType, "ARRIENDO");
    Contract.collection.findOne = async () => ({ ...stored });
    const documents = loadRoute("app/api/contracts/[id]/documents/[kind]/route.js", {
        ...overrides,
        "@/models/client": { exists: async () => true },
        "fs/promises": { mkdir: async () => {}, writeFile: async () => {}, unlink: async () => {}, readFile: async () => Buffer.alloc(0) },
    });
    const pdf = Buffer.from("%PDF-1.7\ncontenido");
    const uploaded = await documents.POST({
        formData: async () => ({ get: () => ({ name: "orden.pdf", type: "application/pdf", size: pdf.length, arrayBuffer: async () => pdf }) }),
    }, { params: Promise.resolve({ id: String(stored._id), kind: "purchase-order" }) });
    assert.equal(uploaded.status, 201);
    assert.equal(stored.purchaseOrderName, "orden.pdf");
    assert.equal((await get({}, context)).body.contract.purchaseOrderName, "orden.pdf");
});

test("el diálogo administra contratos y reintenta la actualización sin duplicar la edición", async (t) => {
    const state = [];
    let index = 0;
    let failRefresh = true;
    let failSave = true;
    let queryOptions;
    let queryState = {};
    const requests = [];
    const data = {
        currentUserId: "vendor",
        contracts: [{
            id: "contract", identifier: 7, clientId: "customer", vendorId: "vendor",
            title: "Contrato original", contractType: null, status: 1, currency: "CLP",
            netAmount: 100, termsOfPayment: "30 días",
        }],
        clients: [{ id: "customer", name: "Cliente", archived: true }],
        vendors: [{ id: "vendor", name: "Vendedor", eligible: true }],
    };
    t.mock.method(globalThis, "fetch", async (url, options) => {
        requests.push({ url, options });
        if (!options.method) return { ok: true, json: async () => data };
        if (failSave) return { ok: false, json: async () => ({ error: "No se pudo guardar." }) };
        if (options.method === "PUT") {
            data.contracts.push({ ...JSON.parse(options.body), id: "new-contract", identifier: 8 });
        } else {
            data.contracts[0].title = JSON.parse(options.body).title;
        }
        return { ok: true, json: async () => ({ id: "contract" }) };
    });
    const fakeReact = {
        useState(initial) {
            const current = index++;
            if (!(current in state)) state[current] = typeof initial === "function" ? initial() : initial;
            return [state[current], (value) => {
                state[current] = typeof value === "function" ? value(state[current]) : value;
            }];
        },
        useEffect() {},
    };
    const AutocompleteStub = () => null;
    const clientFields = clientFieldsModule(idleReact);
    const { default: Dialog } = loadRoute("app/components/panel/EnterpriseContractsDialog.tsx", {
        react: fakeReact,
        "../Autocomplete": AutocompleteStub,
        "./ClientFields": clientFields,
        "@tanstack/react-query": {
            useQuery: (options) => { queryOptions = options; return { data, ...queryState }; },
            useQueryClient: () => ({
                invalidateQueries: async ({ queryKey }) => {
                    if (failRefresh && queryKey[0] === "panel-data") throw new Error("refresh failed");
                },
            }),
        },
    });
    const render = () => {
        index = 0;
        const elements = [];
        const visit = (value) => {
            if (Array.isArray(value)) return value.forEach(visit);
            if (!value || typeof value !== "object" || !value.props) return;
            elements.push(value);
            visit(value.props.children);
        };
        visit(Dialog({ enterpriseId: "enterprise", enterpriseName: "Empresa", onClose: () => {} }));
        return elements;
    };
    let elements = render();
    assert.equal(queryOptions.refetchOnMount, "always");
    assert.equal(await queryOptions.queryFn({ signal: undefined }), data);
    assert.equal(requests.pop().options.cache, "no-store");
    queryState = { isFetching: true };
    elements = render();
    assert.ok(elements.some((element) => element.props.role === "status"));
    assert.ok(!elements.some((element) => element.props["aria-label"] === "Editar contrato Contrato original"));
    queryState = { error: new Error("Error de carga") };
    elements = render();
    assert.ok(elements.some((element) => element.props.role === "alert" && element.props.children === "Error de carga"));
    queryState = {};
    elements = render();
    assert.ok(elements.some((element) => element.type === "h2" && element.props.children === "Administrar contratos"));
    elements.find((element) => element.props["aria-label"] === "Editar contrato Contrato original").props.onClick();
    elements = render();
    assert.ok(elements.some((element) => element.type === "h2" && element.props.children === "Edición de contrato"));
    assert.equal(elements.find((element) => element.type === AutocompleteStub).props.value.name, "Cliente");
    assert.ok(!elements.some((element) => element.type === "input" && element.props.type === "radio"));
    const typeSelect = elements.find((element) => element.type === "label" && element.props.children[0].props.children === "Tipo de contrato *").props.children[1];
    assert.equal(typeSelect.props.value, "");
    elements.find((element) => element.type === "form").props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
    assert.equal(requests.length, 0);
    assert.ok(render().some((element) => element.props.role === "alert" && element.props.children === "Selecciona un tipo de contrato."));
    typeSelect.props.onChange({ target: { value: "SERVICIO" } });
    elements.find((element) => element.type === "input" && element.props.value === "Contrato original")
        .props.onChange({ target: { value: "Contrato editado" } });
    elements = render();
    elements.find((element) => element.type === "form").props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
    elements = render();
    assert.equal(requests[0].url, "/api/holdings/enterprises/enterprise/contracts");
    assert.equal(JSON.parse(requests[0].options.body).title, "Contrato editado");
    assert.equal(JSON.parse(requests[0].options.body).contractType, "SERVICIO");
    assert.ok(elements.some((element) => element.props.role === "alert" && element.props.children === "No se pudo guardar."));
    assert.equal(elements.find((element) => element.type === "input" && element.props.value === "Contrato editado").props.disabled, false);
    failSave = false;
    elements.find((element) => element.type === "form").props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
    elements = render();
    assert.ok(elements.some((element) => element.props.role === "alert" && /se guardó/.test(element.props.children)));
    failRefresh = false;
    elements.find((element) => element.type === "form").props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
    elements = render();
    assert.equal(requests.length, 2);
    assert.ok(elements.some((element) => element.props["aria-label"] === "Editar contrato Contrato editado"));
    data.contracts = [];
    assert.ok(render().some((element) => element.type === "p" && element.props.children === "Esta empresa aún no tiene contratos."));
    const add = render().find((element) => element.props.className?.includes("control-panel-contract-add"));
    assert.match(JSON.stringify(add.props.children), /NUEVO CONTRATO/);
    add.props.onClick();
    elements = render();
    assert.ok(elements.some((element) => element.type === "h2" && element.props.children === "Nuevo contrato"));
    const setField = (label, value) => {
        const field = render().find((element) => element.type === "label" && element.props.children[0].props.children === label);
        field.props.children[1].props.onChange({ target: { value } });
    };
    render().find((element) => element.type === AutocompleteStub).props.onSelect({ id: "customer", name: "Cliente" });
    const vendorSelect = render().find((element) => element.type === "label" && element.props.children[0].props.children === "Vendedor *").props.children[1];
    assert.equal(vendorSelect.props.value, "vendor");
    setField("Título *", "Nuevo");
    setField("Tipo de contrato *", "VENTA");
    assert.equal(render().find((element) => element.type === "input" && element.props.readOnly && element.props.type === "number").props.value, "0");
    setField("Plazo de pago *", "30 días");
    failRefresh = true;
    elements = render();
    elements.find((element) => element.type === "form").props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
    assert.equal(requests[2].options.method, "PUT");
    assert.equal(JSON.parse(requests[2].options.body).vendorId, "vendor");
    assert.equal(JSON.parse(requests[2].options.body).contractType, "VENTA");
    assert.equal(JSON.parse(requests[2].options.body).clientId, "customer");
    assert.equal(JSON.parse(requests[2].options.body).newClient, undefined);
    assert.ok(render().some((element) => element.props.role === "alert" && /se guardó/.test(element.props.children)));
    assert.equal(render().find((element) => element.props.className?.includes("control-panel-client-mode")).props.disabled, true);
    failRefresh = false;
    render().find((element) => element.type === "form").props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
    assert.equal(requests.length, 3);
    assert.ok(render().some((element) => element.props["aria-label"] === "Editar contrato Nuevo"));

    render().find((element) => element.props.className?.includes("control-panel-contract-add")).props.onClick();
    const order = render().filter((element) => (element.type === "label" && element.props.className === "control-panel-field") || element.type === AutocompleteStub)
        .map((element) => element.type === AutocompleteStub ? "Cliente" : element.props.children[0].props.children);
    assert.deepEqual(order.slice(0, 2), ["Vendedor *", "Cliente"]);
    const modes = () => render().filter((element) => element.type === "input" && element.props.type === "radio");
    assert.deepEqual(modes().map((element) => element.props.checked), [true, false]);
    render().find((element) => element.type === AutocompleteStub).props.onSelect({ id: "customer", name: "Cliente" });
    modes()[1].props.onChange();
    assert.deepEqual(modes().map((element) => element.props.checked), [false, true]);
    assert.ok(!render().some((element) => element.type === AutocompleteStub));
    const fields = render().find((element) => element.type === clientFields.default);
    fields.props.onChange("name", "Cliente creado");
    fields.props.onChange("identificationId", "76.123.456-7");
    modes()[0].props.onChange();
    assert.ok(render().some((element) => element.type === AutocompleteStub));
    assert.equal(render().find((element) => element.type === AutocompleteStub).props.value, null);
    assert.ok(!render().some((element) => element.type === clientFields.default));
    modes()[1].props.onChange();
    assert.equal(render().find((element) => element.type === clientFields.default).props.values.name, "Cliente creado");
    setField("Título *", "Con cliente nuevo");
    setField("Tipo de contrato *", "ARRIENDO");
    setField("Plazo de pago *", "15 días");
    render().find((element) => element.type === "form").props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
    const created = JSON.parse(requests[3].options.body);
    assert.equal(requests[3].options.method, "PUT");
    assert.equal(created.clientId, undefined);
    assert.equal(created.newClient.name, "Cliente creado");
    assert.equal(created.newClient.identificationId, "76.123.456-7");
    assert.equal(created.vendorId, "vendor");
    assert.equal(created.contractType, "ARRIENDO");
});

test("la búsqueda de clientes escapa la consulta y acepta RUT con o sin formato", async () => {
    let filter;
    const { GET } = loadRoute("app/api/clients/search/route.js", {
        "next/server": { NextResponse: response },
        "@/app/utils/auth": { auth: async () => ({ user: { id: "user" } }) },
        "@/lib/mongodb": { connectMongoDB: async () => {} },
        "@/models/client": {
            find: (query) => {
                filter = query;
                return { sort: () => ({ limit: () => lean([{ _id: "c1", name: "Acme", identificationId: "76.123.456-7" }]) }) };
            },
        },
    });
    const call = (q) => GET({ url: `http://x/api/clients/search?q=${encodeURIComponent(q)}` });
    assert.deepEqual((await call("a")).body.clients, []);
    assert.equal(filter, undefined);
    const result = await call("761234567");
    assert.deepEqual(result.body.clients, [{ id: "c1", name: "Acme", completeName: "", identificationId: "76.123.456-7", imgLogo: "" }]);
    const patterns = filter.$or.map((condition) => Object.values(condition)[0].$regex);
    assert.ok(patterns.some((pattern) => new RegExp(pattern, "i").test("76.123.456-7")));
    await call("a.b(");
    assert.ok(filter.$or.every((condition) => !new RegExp(Object.values(condition)[0].$regex).test("zzz")));
});

test("la subida de logo valida el tipo real de la imagen y guarda en public/clientes", async () => {
    const written = [];
    let session = { user: { id: "user" } };
    const { POST } = loadRoute("app/api/clients/logo/route.js", {
        "next/server": { NextResponse: response },
        "@/app/utils/auth": { auth: async () => session },
        "fs/promises": { mkdir: async () => {}, writeFile: async (file, buffer) => { written.push([file, buffer]); } },
    });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const upload = (file) => POST({ formData: async () => ({ get: () => file }) });
    const file = (type, buffer, size = buffer.length) => ({ type, size, arrayBuffer: async () => buffer });
    const ok = await upload(file("image/png", png));
    assert.equal(ok.status, 201);
    assert.match(ok.body.path, /^\.\/clientes\/logo-\d+-[a-f\d]{8}\.png$/);
    assert.match(written[0][0], /public[\\/]clientes[\\/]logo-/);
    assert.equal((await upload(file("image/svg+xml", png))).status, 400);
    assert.equal((await upload(file("image/png", Buffer.from("<svg></svg>")))).status, 400);
    assert.equal((await upload(file("image/png", png, 3 * 1024 * 1024))).status, 400);
    assert.equal(written.length, 1);
    session = null;
    assert.equal((await upload(file("image/png", png))).status, 401);
});

test("los documentos validan acceso, formato y tipo, y actualizan solo el campo correspondiente", async () => {
    const contractId = "aaaaaaaaaaaaaaaaaaaaaaaa";
    let session = { user: { id: "holding", role: 2 } };
    let allowed = true;
    let updateSucceeds = true;
    const record = { clientId: "client", vendorId: "vendor", contractType: "VENTA" };
    const files = new Map();
    const removed = [];
    const { GET, POST } = loadRoute("app/api/contracts/[id]/documents/[kind]/route.js", {
        "next/server": { NextResponse: response },
        "mongoose": { isValidObjectId: (id) => id === contractId },
        "@/app/utils/auth": { auth: async () => session },
        "@/app/utils/constants": constants,
        "@/lib/mongodb": { connectMongoDB: async () => {} },
        "@/models/client": { exists: async () => allowed },
        "@/models/user": { findById: () => lean({ clientId: "empresa" }) },
        "@/models/holdings": { exists: async () => allowed },
        "@/models/contract": {
            findById: () => lean(record),
            findOneAndUpdate: async (_filter, update) => {
                if (!updateSucceeds) return null;
                Object.assign(record, update.$set);
                return record;
            },
        },
        "fs/promises": {
            mkdir: async () => {},
            writeFile: async (name, buffer) => { files.set(name, buffer); },
            readFile: async (name) => files.get(name),
            unlink: async (name) => { removed.push(name); files.delete(name); },
        },
    });
    const context = (kind = "purchase-order") => ({ params: Promise.resolve({ id: contractId, kind }) });
    const pdf = Buffer.from("%PDF-1.7\ncontenido");
    const file = (type, buffer, size = buffer.length, name = "archivo.pdf") => ({ name, type, size, arrayBuffer: async () => buffer });
    const upload = (value, kind) => POST({ formData: async () => ({ get: () => value }) }, context(kind));
    session = null;
    assert.equal((await upload(file("application/pdf", pdf))).status, 401);
    session = { user: { id: "holding", role: 2 } };
    allowed = false;
    assert.equal((await upload(file("application/pdf", pdf))).status, 403);
    allowed = true;
    assert.equal((await upload(file("image/svg+xml", pdf))).status, 400);
    assert.equal((await upload(file("application/pdf", Buffer.from("no es pdf")))).status, 400);
    assert.equal((await upload(file("application/pdf", pdf, 11 * 1024 * 1024))).status, 400);
    assert.equal((await POST({ formData: async () => ({ get: () => file("application/pdf", pdf) }) }, context("__proto__"))).status, 400);
    record.contractType = "SERVICIO";
    assert.equal((await upload(file("application/pdf", pdf))).status, 400);
    record.contractType = "VENTA";
    const purchase = await upload(file("application/pdf", pdf, pdf.length, "C:\\documentos\\Órden de compra.pdf"));
    assert.equal(purchase.status, 201);
    assert.match(record.purchaseOrderUrl, /^\/uploads\/contract-[a-f0-9]{32}\.pdf$/);
    assert.equal(record.purchaseOrderName, "Órden de compra.pdf");
    assert.equal(purchase.body.fileName, record.purchaseOrderName);
    assert.equal(record.dispatchGuideUrl, undefined);
    const guide = await upload(file("application/pdf", pdf), "dispatch-guide");
    assert.equal(guide.status, 201);
    assert.equal(record.dispatchGuideName, "archivo.pdf");
    assert.equal(record.purchaseOrderName, "Órden de compra.pdf");
    assert.notEqual(record.purchaseOrderUrl, record.dispatchGuideUrl);
    const download = await GET({}, context());
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf);
    assert.match(download.headers.get("content-disposition"), /^attachment/);
    assert.match(download.headers.get("content-disposition"), /filename\*=UTF-8''%C3%93rden%20de%20compra\.pdf/);
    updateSucceeds = false;
    assert.equal((await upload(file("application/pdf", pdf))).status, 409);
    assert.equal(removed.length, 1);
    assert.equal(files.size, 2);
    assert.equal(record.purchaseOrderName, "Órden de compra.pdf");
    updateSucceeds = true;
    assert.equal((await upload(file("application/pdf", pdf, pdf.length, "reemplazo.pdf"))).status, 201);
    assert.equal(record.purchaseOrderName, "reemplazo.pdf");
    assert.equal(record.dispatchGuideName, "archivo.pdf");
    record.purchaseOrderUrl = "/uploads/../secreto.pdf";
    assert.equal((await GET({}, context())).status, 404);
});

test("las zonas de documentos muestran progreso, errores y el resultado de la carga", async (t) => {
    const state = [];
    let index = 0;
    let request;
    const invalidated = [];
    const previous = globalThis.XMLHttpRequest;
    t.after(() => {
        if (previous === undefined) delete globalThis.XMLHttpRequest;
        else globalThis.XMLHttpRequest = previous;
    });
    globalThis.XMLHttpRequest = class {
        constructor() { request = this; this.upload = {}; }
        open(method, url) { this.method = method; this.url = url; }
        send(body) { this.body = body; }
        abort() {}
    };
    const React = {
        useId: () => "document-id",
        useState(initial) {
            const current = index++;
            if (!(current in state)) state[current] = initial;
            return [state[current], (value) => {
                state[current] = typeof value === "function" ? value(state[current]) : value;
            }];
        },
        useRef(initial) {
            const current = index++;
            if (!(current in state)) state[current] = { current: initial };
            return state[current];
        },
        useEffect() {},
    };
    const { default: Documents } = loadRoute("app/components/panel/ContractDocuments.tsx", {
        react: React,
        "@tanstack/react-query": { useQueryClient: () => ({
            invalidateQueries: async ({ queryKey }) => { invalidated.push(queryKey); },
        }) },
    });
    const render = (orderDocumentType) => {
        index = 0;
        const elements = [];
        const visit = (value) => {
            if (Array.isArray(value)) return value.forEach(visit);
            if (!value || typeof value !== "object" || !value.props) return;
            elements.push(value);
            visit(value.props.children);
        };
        visit(Documents({ contract: {
            id: "contract", orderDocumentType, purchaseOrderUrl: null, dispatchGuideUrl: "/uploads/old.pdf", dispatchGuideName: null,
        } }));
        return elements;
    };
    assert.ok(render().some((element) => element.type === "span" && element.props.children === "Documento cargado"));
    let elements = render();
    const help = elements.find((element) => element.props["aria-label"] === "Información sobre documentos obligatorios");
    const tooltip = elements.find((element) => element.props.role === "tooltip");
    assert.equal(help.props["aria-describedby"], tooltip.props.id);
    assert.deepEqual(tooltip.props.children.map((item) => item.props.children), [
        "OC: Orden de compra",
        "HES: Hoja de estado de servicio",
        "EDP: Estado de progreso",
        "GD: Guía de despacho",
        "Archivos no vacíos en PDF, PNG o JPG; máximo 10 MB.",
    ]);
    help.props.onFocus();
    assert.ok(render().some((element) => element.props.className === "contract-documents-help is-open"));
    render().find((element) => element.props["aria-label"] === "Información sobre documentos obligatorios")
        .props.onKeyDown({ key: "Escape", stopPropagation() {} });
    assert.ok(render().some((element) => element.props.className === "contract-documents-help"));
    assert.ok(!render().some((element) => element.props.className === "contract-document-heading" || element.props.className === "contract-documents-hint"));
    for (const [type, label] of [["HES", "Hoja de estado de servicio"], ["EDP", "Estado de progreso"]]) {
        elements = render(type);
        assert.ok(elements.some((element) => element.props["aria-label"] === `Subir ${label}`));
        assert.ok(elements.some((element) => element.type === "strong" && element.props.children === type));
    }
    const select = (file) => render().find((element) => element.props["aria-label"] === "Subir Orden de compra")
        .props.onChange({ target: { files: [file], value: "file" } });
    select(new File(["no"], "bad.txt", { type: "text/plain" }));
    assert.ok(render().some((element) => element.props.role === "alert"));
    select(new File(["%PDF-1.7"], "test.pdf", { type: "application/pdf" }));
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/api/contracts/contract/documents/purchase-order");
    request.upload.onprogress({ lengthComputable: true, loaded: 1, total: 2 });
    assert.equal(render().find((element) => element.type === "progress").props.value, 50);
    request.status = 201;
    request.response = { url: "/uploads/document.pdf", fileName: "test.pdf" };
    request.onload();
    await new Promise(setImmediate);
    assert.ok(render().some((element) => element.props["aria-label"] === "Reemplazar Orden de compra"));
    assert.ok(render().some((element) => element.type === "a" && element.props.href.endsWith("/purchase-order")));
    assert.ok(render().some((element) => element.type === "span" && element.props.children === "test.pdf"));
    assert.deepEqual(invalidated, [["panel-data"], ["enterprise-contracts"]]);
    render().find((element) => element.props["aria-label"] === "Reemplazar Orden de compra")
        .props.onChange({ target: { files: [new File(["%PDF-1.7"], "nueva.pdf", { type: "application/pdf" })], value: "file" } });
    request.status = 201;
    request.response = { url: "/uploads/new.pdf", fileName: "nueva.pdf" };
    request.onload();
    assert.ok(render().some((element) => element.type === "span" && element.props.children === "nueva.pdf"));
    assert.ok(!render().some((element) => element.type === "span" && element.props.children === "test.pdf"));
});

test("el panel reserva la gestión de contratos para el cliente relacionado", () => {
    const React = require("react");
    const { renderToStaticMarkup } = require("react-dom/server");
    const { default: ControlPanel } = loadRoute("app/components/panel/ControlPanel.tsx", {
        "@tanstack/react-query": {
            useQuery: () => ({}),
            useQueryClient: () => ({}),
        },
        "next/navigation": { useRouter: () => ({ push: () => {} }) },
        "@/lib/clientImage": { getClientImageSrc: () => "" },
        "@/app/utils/constants": constants,
        "./ProjectWorkflowPanel": () => null,
        "./EnterpriseContractsDialog": () => null,
        "./ContractDocuments": () => React.createElement("div", { "data-testid": "documentos" }),
        "./ContractDetails": () => null,
        "./ClientFields": clientFieldsModule(idleReact),
    });
    const related = {
        id: "cliente",
        nodeId: "related-empresa-cliente",
        parentEnterpriseId: "empresa",
        name: "Cliente",
        type: "client",
        archived: false,
        health: 80,
        alerts: [],
        logo: "",
        revenue: 0,
        growth: 0,
        contracts: [{
            id: "contrato",
            name: "Contrato",
            status: "active",
            profitability: null,
            netAmount: 123400000,
            currency: "CLP",
            contractType: "ARRIENDO",
            notificationCount: 1,
            notifications: [{ type: "payment", message: "Pago pendiente" }],
        }],
    };
    const enterprise = { ...related, id: "empresa", nodeId: undefined, parentEnterpriseId: undefined, name: "Empresa", contracts: [], enterpriseContractCount: 1, relatedClients: [related] };
    const props = {
        companyData: { viewerRole: 2, central: { health: 95, efficiency: 95 }, clients: [enterprise] },
        selectedContractId: null,
        includeArchivedClients: false,
        isVisible: true,
        onClose: () => {},
        onToggleArchivedClients: () => {},
        onClientStatusChanged: () => {},
        selectClient: () => {},
        selectContract: () => {},
    };
    const enterpriseHtml = renderToStaticMarkup(React.createElement(ControlPanel, { ...props, selectedClientId: "empresa" }));
    assert.match(enterpriseHtml, /Administrar contratos/);
    assert.match(enterpriseHtml, /aria-label="Editar cliente Empresa"/);
    assert.match(enterpriseHtml, /<button aria-label="Editar cliente Empresa"/);
    assert.match(enterpriseHtml, /Pago pendiente/);
    assert.doesNotMatch(enterpriseHtml, /NUEVO CONTRATO/);
    const customerHtml = renderToStaticMarkup(React.createElement(ControlPanel, { ...props, selectedClientId: related.nodeId }));
    assert.match(customerHtml, /NUEVO CONTRATO/);
    assert.match(customerHtml, /Contrato/);
    assert.match(customerHtml, /aria-label="Editar cliente Cliente"/);
    assert.match(customerHtml, /<button aria-label="Editar cliente Cliente"/);
    assert.doesNotMatch(customerHtml, /Administrar contratos/);
    assert.doesNotMatch(customerHtml, /Contraer datos de la empresa/);
    assert.doesNotMatch(customerHtml, /Editar datos/);
    const contractHtml = renderToStaticMarkup(React.createElement(ControlPanel, { ...props, selectedClientId: related.nodeId, selectedContractId: "contrato" }));
    assert.match(contractHtml, /Monto neto/);
    assert.match(contractHtml, /CLP/);
    assert.match(contractHtml, /123,4/);
    assert.doesNotMatch(contractHtml, /Rentabilidad anual/);
    const statusPosition = contractHtml.indexOf('class="contract-summary-status"');
    const scrollPosition = contractHtml.indexOf("control-panel-content is-contract-details");
    assert.ok(statusPosition >= 0 && statusPosition < scrollPosition);
    assert.match(contractHtml.slice(statusPosition, scrollPosition), /aria-label="1 notificaciones"/);
    assert.match(contractHtml.slice(statusPosition, scrollPosition), />Activo<\/span>/);
    const summary = contractHtml.match(/<section class="contract-summary-card" aria-label="Resumen del contrato">.*?<\/section>/)[0];
    const order = [
        ">active</p>",
        ">ARRIENDO</p>",
        "<h2>Cliente</h2>",
        "Contrato · Contrato",
        "Monto neto",
        'data-testid="documentos"',
    ].map((text) => summary.indexOf(text));
    assert.ok(order.every((position) => position >= 0));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test("la cabecera de empresa muestra el logo y permite contraer y expandir sus datos", () => {
    const state = [];
    let index = 0;
    const fakeReact = {
        useState(initial) {
            const current = index++;
            if (!(current in state)) state[current] = typeof initial === "function" ? initial() : initial;
            return [state[current], (value) => {
                state[current] = typeof value === "function" ? value(state[current]) : value;
            }];
        },
        useRef(initial) {
            const current = index++;
            if (!(current in state)) state[current] = { current: initial };
            return state[current];
        },
        useEffect() {},
    };
    const { default: ControlPanel } = loadRoute("app/components/panel/ControlPanel.tsx", {
        react: fakeReact,
        "@tanstack/react-query": { useQuery: () => ({}), useQueryClient: () => ({}) },
        "next/navigation": { useRouter: () => ({ push: () => {} }) },
        "@/lib/clientImage": { getClientImageSrc: (path) => path || "" },
        "@/app/utils/constants": constants,
        "./ProjectWorkflowPanel": () => null,
        "./EnterpriseContractsDialog": () => null,
        "./ContractDocuments": () => null,
        "./ContractDetails": () => null,
        "./ClientFields": clientFieldsModule(idleReact),
    });
    const enterprise = {
        id: "empresa", name: "Empresa", type: "client", logo: "/empresa.png",
        completeName: "Empresa S.A.", archived: false, health: 80, alerts: [],
        revenue: 0, growth: 0, contracts: [], enterpriseContractCount: 0, relatedClients: [],
    };
    const props = {
        companyData: { viewerRole: 2, central: { health: 95, efficiency: 95 }, clients: [enterprise] },
        selectedClientId: "empresa",
        selectedContractId: null,
        includeArchivedClients: false,
        isVisible: true,
        onClose: () => {},
        onToggleArchivedClients: () => {},
        onClientStatusChanged: () => {},
        selectClient: () => {},
        selectContract: () => {},
    };
    const render = () => {
        index = 0;
        const elements = [];
        const visit = (value) => {
            if (Array.isArray(value)) return value.forEach(visit);
            if (!value || typeof value !== "object" || !value.props) return;
            elements.push(value);
            visit(value.props.children);
        };
        visit(ControlPanel(props));
        return elements;
    };
    let elements = render();
    const heading = elements.find((element) => element.props.className === "control-panel-client-heading");
    const children = heading.props.children.filter(Boolean);
    assert.equal(children[0].type, "img");
    assert.equal(children[0].props.src, "/empresa.png");
    assert.equal(children[1].type, "h2");
    assert.equal(children[2].props["aria-label"], "Editar cliente Empresa");
    assert.equal(children[3].props["aria-label"], "Administrar contratos de Empresa: 0 contratos");
    const badge = () => render().find((element) => element.props.className === "control-panel-enterprise-contract-count").props.children;
    assert.equal(badge(), 0);
    enterprise.enterpriseContractCount = 9;
    assert.equal(badge(), 9);
    enterprise.enterpriseContractCount = 10;
    assert.equal(badge(), "9+");
    elements = render();
    const manage = elements.find((element) => element.props.title === "Administrar contratos");
    assert.equal(manage.props["aria-label"], "Administrar contratos de Empresa: 10 contratos");
    const toggle = elements.find((element) => element.props["aria-controls"] === "enterprise-info");
    assert.equal(toggle.props["aria-expanded"], true);
    toggle.props.onClick();
    elements = render();
    assert.equal(elements.find((element) => element.props["aria-label"] === "Expandir datos de la empresa").props["aria-expanded"], false);
    const details = elements.find((element) => element.props.id === "enterprise-info");
    assert.equal(details.props["aria-hidden"], true);
    assert.equal(details.props.inert, true);
    elements.find((element) => element.props.title === "Administrar contratos").props.onClick();
    elements = render();
    assert.ok(elements.some((element) => element.props.enterpriseId === "empresa" && element.props.enterpriseName === "Empresa"));
    elements.find((element) => element.props["aria-label"] === "Expandir datos de la empresa").props.onClick();
    elements = render();
    assert.equal(elements.find((element) => element.props.id === "enterprise-info").props["aria-hidden"], false);
});

test("el diálogo edita el cliente seleccionado y reintenta la actualización sin volver a guardar", async (t) => {
    const state = [];
    let index = 0;
    let failRefresh = true;
    let failLoad = false;
    const requests = [];
    t.mock.method(globalThis, "fetch", async (url, options = {}) => {
        requests.push({ url, options });
        if (!options.method) {
            if (failLoad) return { ok: false };
            return {
                ok: true,
                json: async () => ({ client: {
                    name: "Cliente original",
                    completeName: "Razón social",
                    identificationType: "DNI",
                    orderDocumentType: "HES",
                    email: "cliente@example.test",
                    imgLogo: "./profiles/cliente.png",
                } }),
            };
        }
        if (url === "/api/clients") {
            return { ok: true, json: async () => ({ clientId: "nuevo" }) };
        }
        return { ok: true };
    });
    const fakeReact = {
        useState(initial) {
            const current = index++;
            if (!(current in state)) state[current] = typeof initial === "function" ? initial() : initial;
            return [state[current], (value) => {
                state[current] = typeof value === "function" ? value(state[current]) : value;
            }];
        },
        useRef(initial) {
            const current = index++;
            if (!(current in state)) state[current] = { current: initial };
            return state[current];
        },
        useEffect() {},
    };
    const clientFields = clientFieldsModule(fakeReact);
    const { default: ControlPanel } = loadRoute("app/components/panel/ControlPanel.tsx", {
        react: fakeReact,
        "@tanstack/react-query": {
            useQuery: () => ({}),
            useQueryClient: () => ({
                invalidateQueries: async ({ queryKey }) => {
                    if (failRefresh && queryKey[0] === "panel-data") {
                        throw new Error("refresh failed");
                    }
                },
                getQueryData: () => ({ clients: [{ id: "nuevo" }] }),
            }),
        },
        "next/navigation": { useRouter: () => ({ push: () => assert.fail("unexpected navigation") }) },
        "@/lib/clientImage": { getClientImageSrc: () => "" },
        "@/app/utils/constants": constants,
        "./ProjectWorkflowPanel": () => null,
        "./EnterpriseContractsDialog": () => null,
        "./ContractDocuments": () => null,
        "./ContractDetails": () => null,
        "./ClientFields": clientFields,
    });
    const client = {
        id: "cliente",
        nodeId: "related-empresa-cliente",
        parentEnterpriseId: "empresa",
        name: "Cliente original",
        type: "client",
        archived: false,
        health: 80,
        alerts: [],
        logo: "",
        revenue: 0,
        growth: 0,
        contracts: [],
    };
    const enterprise = { ...client, id: "empresa", nodeId: undefined, parentEnterpriseId: undefined, relatedClients: [client] };
    const props = {
        companyData: { viewerRole: 2, central: { health: 95, efficiency: 95 }, clients: [enterprise] },
        selectedClientId: client.nodeId,
        selectedContractId: null,
        includeArchivedClients: false,
        isVisible: true,
        onClose: () => {},
        onToggleArchivedClients: () => {},
        onClientStatusChanged: () => {},
        selectClient: () => {},
        selectContract: () => {},
    };
    const render = () => {
        index = 0;
        const elements = [];
        const visit = (value) => {
            if (Array.isArray(value)) return value.forEach(visit);
            if (!value || typeof value !== "object" || !value.props) return;
            elements.push(value);
            visit(value.props.children);
            if (value.type === clientFields.default) visit(value.type(value.props));
        };
        visit(ControlPanel(props));
        return elements;
    };
    let elements = render();
    elements.find((element) => element.props["aria-label"] === "Editar cliente Cliente original").props.onClick();
    await new Promise(setImmediate);
    elements = render();
    assert.equal(requests[0].url, "/api/clients/cliente");
    assert.ok(elements.some((element) => element.type === "h2" && element.props.children === "Edición de datos"));
    const nameInput = elements.find((element) => element.type === "input" && element.props.value === "Cliente original");
    assert.ok(nameInput);
    assert.ok(elements.some((element) => element.type === "select" && element.props.value === "DNI"));
    let orderOptions = elements.filter((element) => element.type === "input" && element.props.name === "orderDocumentType");
    assert.deepEqual(orderOptions.map((element) => element.props.value), ["OC", "HES", "EDP"]);
    assert.equal(orderOptions.find((element) => element.props.value === "HES").props.checked, true);
    orderOptions.find((element) => element.props.value === "EDP").props.onChange();
    nameInput.props.onChange({ target: { value: "Cliente editado" } });
    elements = render();
    const form = elements.find((element) => element.type === "form");
    await form.props.onSubmit({ preventDefault() {} });
    elements = render();
    assert.equal(requests[1].url, "/api/clients/cliente");
    assert.equal(requests[1].options.method, "POST");
    assert.equal(JSON.parse(requests[1].options.body).name, "Cliente editado");
    assert.equal(JSON.parse(requests[1].options.body).completeName, "Razón social");
    assert.equal(JSON.parse(requests[1].options.body).identificationType, "DNI");
    assert.equal(JSON.parse(requests[1].options.body).orderDocumentType, "EDP");
    assert.equal(JSON.parse(requests[1].options.body).imgLogo, "./profiles/cliente.png");
    assert.ok(elements.some((element) => element.props.role === "alert" && /se guardaron/.test(element.props.children)));
    assert.ok(elements.find((element) => element.type === "input" && element.props.value === "Cliente editado").props.disabled);
    failRefresh = false;
    await elements.find((element) => element.type === "form").props.onSubmit({ preventDefault() {} });
    assert.equal(requests.length, 2);
    assert.ok(!render().some((element) => element.props.role === "dialog"));

    failLoad = true;
    render().find((element) => element.props["aria-label"] === "Editar cliente Cliente original").props.onClick();
    await new Promise(setImmediate);
    elements = render();
    assert.ok(elements.some((element) => element.props.role === "alert" && /cargar/.test(element.props.children)));
    assert.ok(!elements.some((element) => element.type === "form"));
    failLoad = false;
    elements.find((element) => element.type === "button" && element.props.children === "Reintentar").props.onClick();
    await new Promise(setImmediate);
    assert.ok(render().some((element) => element.type === "input" && element.props.value === "Cliente original"));
    render().find((element) => element.props["aria-label"] === "Cerrar").props.onClick();
    props.selectedClientId = null;
    render().find((element) => element.type === "button" && element.props.children === "Agregar cliente").props.onClick();
    elements = render();
    assert.ok(elements.some((element) => element.type === "h2" && element.props.children === "Agregar cliente"));
    orderOptions = elements.filter((element) => element.type === "input" && element.props.name === "orderDocumentType");
    assert.equal(orderOptions.find((element) => element.props.value === "OC").props.checked, true);
    orderOptions.find((element) => element.props.value === "HES").props.onChange();
    elements = render();
    assert.equal(elements.find((element) => element.type === "input" && element.props.name === "orderDocumentType" && element.props.value === "HES").props.checked, true);
    elements.find((element) => element.type === "input" && element.props.value === "" && element.props.required)
        .props.onChange({ target: { value: "Cliente nuevo" } });
    await render().find((element) => element.type === "form").props.onSubmit({ preventDefault() {} });
    const creation = requests.find((entry) => entry.url === "/api/clients" && entry.options.method === "POST");
    assert.equal(JSON.parse(creation.options.body).orderDocumentType, "HES");
});

test("la edición conserva el tipo de orden y rechaza valores inválidos", async () => {
    let updated;
    const { POST } = loadRoute("app/api/clients/[id]/route.js", {
        "next/server": { NextResponse: response },
        "@/lib/mongodb": { connectMongoDB: async () => {} },
        "@/models/client": {
            findByIdAndUpdate: async (_id, fields, options) => {
                updated = fields;
                assert.equal(options.runValidators, true);
                return fields;
            },
        },
    });
    const context = { params: Promise.resolve({ id: "cliente" }) };
    const request = (body) => ({ json: async () => body });
    assert.equal((await POST(request({ name: "Cliente", orderDocumentType: "HES" }), context)).status, 200);
    assert.equal(updated.orderDocumentType, "HES");
    assert.equal((await POST(request({ name: "Cliente", orderDocumentType: "INVALIDO" }), context)).status, 400);
    assert.equal((await POST(request({ name: "Cliente" }), context)).status, 200);
    assert.equal(Object.hasOwn(updated, "orderDocumentType"), false);
});

test("se rechaza la creación y consulta sin sesión", async () => {
    const env = setup({ current: null });
    assert.equal((await env.post(request("Cliente"))).status, 401);
    assert.equal((await env.dashboard(dashboardRequest())).status, 401);
    assert.deepEqual(env.clients, []);
});

test("si falla la asociación se revierte la creación del cliente", async () => {
    const env = setup({ current: { user: { id: "user-1", role: 2 } } });
    env.failLink();
    const result = await env.post(request("Cliente"));
    assert.equal(result.status, 500);
    assert.deepEqual(env.clients, []);
});

test("si falla la reversión se advierte que no debe reintentarse", async () => {
    const env = setup({ current: { user: { id: "user-1", role: 2 } } });
    env.failLink();
    env.failCleanup();
    const result = await env.post(request("Cliente"));
    assert.equal(result.status, 500);
    assert.match(result.body.error, /antes de reintentar/);
    assert.equal(env.clients.length, 1);
});
