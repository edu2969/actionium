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
            filter.vendorId
                ? filter.vendorId.$in.includes(contract.vendorId)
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

    const related = await env.addClient({ name: "Cliente común" });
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
    assert.equal(second.body.clientId, "client-2");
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
    const req = () => ({ json: async () => ({ enterpriseId, vendorId, title: "Contrato" }) });
    session = null;
    assert.equal((await POST(req())).status, 401);
    session = { user: { id: "user-1", role: 2 } };
    vendorExists = false;
    assert.equal((await POST(req())).status, 403);
    vendorExists = true;
    holdingExists = false;
    assert.equal((await POST(req())).status, 403);
    assert.equal((await POST({
        json: async () => ({ vendorId, title: "Contrato" }),
    })).status, 403);
    holdingExists = true;
    assert.equal((await POST(req())).status, 200);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].vendorId, vendorId);
    assert.equal(saved[0].enterpriseId, undefined);
    session = { user: { id: "admin", role: 1 } };
    assert.equal((await POST({
        json: async () => ({ title: "Contrato anterior" }),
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
            find: (filter) => lean(records.filter((item) => filter.vendorId.$in.includes(item.vendorId))),
            countDocuments: async () => records.length,
            create: async (fields) => {
                const item = { ...fields, _id: "666666666666666666666666" };
                records.push(item);
                return item;
            },
            findOneAndUpdate: async (filter, update) => {
                const item = records.find((record) => record._id === filter._id && filter.vendorId.$in.includes(record.vendorId));
                if (!item) return null;
                Object.assign(item, update.$set);
                return item;
            },
        },
    });
    const context = (idValue) => ({ params: Promise.resolve({ id: idValue }) });
    const body = {
        contractId: contract, clientId: customer, vendorId: vendor, title: "Editado",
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
    assert.equal((await POST(request({ ...body, creatorId: otherVendor }), context(company))).status, 200);
    assert.equal(records[0].title, "Editado");
    assert.equal(records[0].creatorId, undefined);
    assert.equal(records[1].title, "Ajeno");
    assert.equal((await GET({}, context(company))).body.contracts[0].netAmount, 250);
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
    assert.deepEqual((await GET({}, context(company))).body.contracts.map((item) => item.id), [contract, created.body.id]);
    assert.equal((await POST(request({ ...body, vendorId: "888888888888888888888888" }), context(company))).status, 400);
    assert.equal((await PUT(request({ ...body, vendorId: "888888888888888888888888" }), context(company))).status, 201);
    assert.deepEqual(updates, [["888888888888888888888888", company]]);
    const { clientId: _omitted, ...withoutClient } = body;
    const newClient = { name: " Cliente Nuevo ", identificationId: "76.123.456-7", imgLogo: "./clientes/logo-1.png" };
    assert.equal((await PUT(request({ ...withoutClient, newClient: { ...newClient, imgLogo: "../secreto.png" } }), context(company))).status, 400);
    assert.equal((await PUT(request({ ...withoutClient, newClient: { ...newClient, imgLogo: "./clientes/../x.png" } }), context(company))).status, 400);
    assert.equal((await PUT(request({ ...withoutClient, newClient: { name: "  " } }), context(company))).status, 400);
    assert.equal((await POST(request({ ...withoutClient, newClient }), context(company))).status, 400);
    assert.equal(createdClients.length, 0);
    const withNew = await PUT(request({ ...withoutClient, newClient }), context(company));
    assert.equal(withNew.status, 201);
    assert.equal(withNew.body.clientId, "999999999999999999999999");
    assert.equal(createdClients[0].name, "Cliente Nuevo");
    assert.equal(createdClients[0].imgLogo, "./clientes/logo-1.png");
    assert.equal(records.at(-1).clientId, "999999999999999999999999");
    assert.deepEqual(deletedClients, []);
    session = null;
    assert.equal((await GET({}, context(company))).status, 401);
    assert.equal((await PUT(request(body), context(company))).status, 401);
    session = { user: { id: "holding-user", role: 1 } };
    assert.equal((await GET({}, context(company))).status, 403);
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
            title: "Contrato original", status: 1, currency: "CLP",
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
    elements.find((element) => element.type === "input" && element.props.value === "Contrato original")
        .props.onChange({ target: { value: "Contrato editado" } });
    elements = render();
    elements.find((element) => element.type === "form").props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
    elements = render();
    assert.equal(requests[0].url, "/api/holdings/enterprises/enterprise/contracts");
    assert.equal(JSON.parse(requests[0].options.body).title, "Contrato editado");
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
    setField("Monto neto *", "123");
    setField("Plazo de pago *", "30 días");
    failRefresh = true;
    elements = render();
    elements.find((element) => element.type === "form").props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
    assert.equal(requests[2].options.method, "PUT");
    assert.equal(JSON.parse(requests[2].options.body).vendorId, "vendor");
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
    setField("Monto neto *", "50");
    setField("Plazo de pago *", "15 días");
    render().find((element) => element.type === "form").props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
    const created = JSON.parse(requests[3].options.body);
    assert.equal(requests[3].options.method, "PUT");
    assert.equal(created.clientId, undefined);
    assert.equal(created.newClient.name, "Cliente creado");
    assert.equal(created.newClient.identificationId, "76.123.456-7");
    assert.equal(created.vendorId, "vendor");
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
                    email: "cliente@example.test",
                    imgLogo: "./profiles/cliente.png",
                } }),
            };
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
            }),
        },
        "next/navigation": { useRouter: () => ({ push: () => assert.fail("unexpected navigation") }) },
        "@/lib/clientImage": { getClientImageSrc: () => "" },
        "@/app/utils/constants": constants,
        "./ProjectWorkflowPanel": () => null,
        "./EnterpriseContractsDialog": () => null,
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
    assert.ok(render().some((element) => element.type === "h2" && element.props.children === "Agregar cliente"));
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
