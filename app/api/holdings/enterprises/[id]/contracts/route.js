import mongoose from "mongoose";
import { NextResponse } from "next/server";
import { auth } from "@/app/utils/auth";
import { USER_ROLE } from "@/app/utils/constants";
import { connectMongoDB } from "@/lib/mongodb";
import Client from "@/models/client";
import Contract from "@/models/contract";
import Holding from "@/models/holdings";
import User from "@/models/user";

async function getEnterpriseAccess(params) {
    const session = await auth();
    if (!session?.user?.id) {
        return { error: "Unauthorized", status: 401 };
    }
    const { id } = await params;
    if (session.user.role !== USER_ROLE.holding || !mongoose.isValidObjectId(id)) {
        return { error: "Empresa inválida.", status: 403 };
    }
    await connectMongoDB();
    if (!await Holding.exists({ userId: session.user.id, enterpriseIds: id })) {
        return { error: "La empresa no pertenece al holding.", status: 403 };
    }
    const vendors = (await User.find({ clientId: id }, { _id: 1, name: 1, role: 1 }).lean())
        .map((vendor) => ({ ...vendor, eligible: vendor.role === session.user.role, linked: true }));
    // El usuario en sesión siempre es seleccionable; se vincula a la empresa al crear el contrato.
    if (!vendors.some((vendor) => vendor._id.toString() === session.user.id)) {
        const self = await User.findById(session.user.id, { _id: 1, name: 1, role: 1 }).lean();
        if (self) vendors.push({ ...self, eligible: true, linked: false });
    }
    return { vendors, userId: session.user.id, enterpriseId: id };
}

function contractScope(access) {
    return { $or: [
        { providerEnterpriseId: access.enterpriseId },
        { providerEnterpriseId: null, vendorId: { $in: access.vendors.filter((vendor) => vendor.linked).map((vendor) => vendor._id) } },
    ] };
}

const NEW_CLIENT_TEXT_FIELDS = ["completeName", "identificationId", "identificationType", "email", "address"];
const LOGO_PATH = /^\.\/clientes\/[\w.-]+$/;

function validNewClient(client) {
    return !!client && typeof client === "object" &&
        typeof client.name === "string" && !!client.name.trim() &&
        NEW_CLIENT_TEXT_FIELDS.every((field) => client[field] === undefined || typeof client[field] === "string") &&
        (client.orderDocumentType === undefined || ["OC", "HES", "EDP"].includes(client.orderDocumentType)) &&
        (client.imgLogo === undefined || client.imgLogo === "" || (typeof client.imgLogo === "string" && LOGO_PATH.test(client.imgLogo) && !client.imgLogo.includes("..")));
}

function newClientFields(client) {
    const fields = { name: client.name.trim(), imgLogo: client.imgLogo ?? "", orderDocumentType: client.orderDocumentType ?? "OC" };
    for (const field of NEW_CLIENT_TEXT_FIELDS) fields[field] = (client[field] ?? "").trim();
    return fields;
}

function validFields(body, vendors, requireEligible = false, allowNewClient = false) {
    return body &&
        (allowNewClient && body.newClient !== undefined
            ? validNewClient(body.newClient)
            : mongoose.isValidObjectId(body.clientId)) &&
        mongoose.isValidObjectId(body.vendorId) &&
        vendors.some((vendor) => vendor._id.toString() === body.vendorId && (!requireEligible || vendor.eligible)) &&
        typeof body.title === "string" && !!body.title.trim() &&
        ["SERVICIO", "ARRIENDO", "VENTA"].includes(body.contractType) &&
        Number.isInteger(body.status) && body.status >= 0 && body.status <= 4 &&
        typeof body.currency === "string" && !!body.currency.trim() &&
        typeof body.netAmount === "number" && Number.isFinite(body.netAmount) && body.netAmount >= 0 &&
        typeof body.termsOfPayment === "string" && !!body.termsOfPayment.trim();
}

function contractFields(body, clientId = body.clientId) {
    return {
        clientId,
        vendorId: body.vendorId,
        title: body.title.trim(),
        contractType: body.contractType,
        status: body.status,
        currency: body.currency.trim(),
        netAmount: body.netAmount,
        termsOfPayment: body.termsOfPayment.trim(),
    };
}

export async function GET(_req, { params }) {
    try {
        const access = await getEnterpriseAccess(params);
        if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });

        const [contracts, clients] = await Promise.all([
            Contract.find(contractScope(access)).lean(),
            Client.find({}, { _id: 1, name: 1, archived: 1, preferences: 1 }).lean(),
        ]);
        return NextResponse.json({
            currentUserId: access.userId,
            contracts: contracts.map((contract) => ({
                id: contract._id.toString(),
                identifier: contract.identifier,
                clientId: contract.clientId?.toString() ?? "",
                vendorId: contract.vendorId?.toString() ?? "",
                title: contract.title,
                contractType: contract.contractType ?? null,
                status: contract.status,
                currency: contract.currency,
                netAmount: contract.netAmount,
                termsOfPayment: contract.termsOfPayment,
            })),
            clients: clients.map((client) => ({
                id: client._id.toString(),
                name: client.name,
                archived: (client.preferences?.archived ?? client.archived) === true,
            })),
            vendors: access.vendors.map((vendor) => ({
                id: vendor._id.toString(),
                name: vendor.name,
                eligible: vendor.eligible,
            })),
        });
    } catch (error) {
        console.error("Error fetching enterprise contracts:", error);
        return NextResponse.json({ error: "No se pudieron cargar los contratos." }, { status: 500 });
    }
}

export async function POST(req, { params }) {
    try {
        const access = await getEnterpriseAccess(params);
        if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
        const body = await req.json();
        if (!mongoose.isValidObjectId(body.contractId)) {
            return NextResponse.json({ error: "Los datos del contrato no son válidos." }, { status: 400 });
        }
        const existing = await Contract.findOne({ _id: body.contractId, ...contractScope(access) }).lean();
        if (!existing) return NextResponse.json({ error: "Contrato no encontrado en esta empresa." }, { status: 404 });
        const permittedVendors = access.vendors.filter((vendor) => vendor.linked);
        if (existing.providerEnterpriseId && existing.vendorId) permittedVendors.push({ _id: existing.vendorId });
        if (!validFields(body, permittedVendors)) {
            return NextResponse.json({ error: "Los datos del contrato no son válidos." }, { status: 400 });
        }
        if (!await Client.exists({ _id: body.clientId })) {
            return NextResponse.json({ error: "El cliente no existe." }, { status: 400 });
        }
        if (existing.equipmentDetailsManaged &&
            (String(existing.clientId) !== body.clientId || String(existing.vendorId) !== body.vendorId ||
             existing.currency !== body.currency.trim() || existing.contractType !== body.contractType)) {
            return NextResponse.json({ error: "No se puede cambiar cliente, vendedor, moneda o tipo de un contrato con detalles de equipo." }, { status: 409 });
        }
        const fields = contractFields(body);
        if (existing.equipmentDetailsManaged) delete fields.netAmount;
        const contract = await Contract.findOneAndUpdate(
            { _id: body.contractId, ...contractScope(access),
              equipmentDetailsManaged: existing.equipmentDetailsManaged ? true : { $ne: true } },
            { $set: fields },
            { new: true, runValidators: true }
        );
        if (!contract) {
            return NextResponse.json({ error: "El contrato cambió; vuelve a cargarlo." }, { status: 409 });
        }

        return NextResponse.json({ id: contract._id.toString() });
    } catch (error) {
        console.error("Error updating enterprise contract:", error);
        return NextResponse.json({ error: "No se pudo guardar el contrato." }, { status: 500 });
    }
}

export async function PUT(req, { params }) {
    try {
        const access = await getEnterpriseAccess(params);
        if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
        const body = await req.json();
        if (!validFields(body, access.vendors, true, true)) {
            return NextResponse.json({ error: "Los datos del contrato no son válidos." }, { status: 400 });
        }
        const isNewClient = body.newClient !== undefined;
        if (!isNewClient && !await Client.exists({ _id: body.clientId })) {
            return NextResponse.json({ error: "El cliente no existe." }, { status: 400 });
        }
        const vendor = access.vendors.find((item) => item._id.toString() === body.vendorId);
        const newClient = isNewClient ? await Client.create(newClientFields(body.newClient)) : null;
        let contract;
        try {
            contract = await Contract.create({
                ...contractFields(body, newClient ? newClient._id : body.clientId),
                netAmount: 0,
                equipmentDetailsManaged: true,
                providerEnterpriseId: access.enterpriseId,
                identifier: await Contract.countDocuments() + 1,
                creatorId: access.userId,
                createdAt: new Date(),
            });
        } catch (error) {
            if (newClient) {
                await Client.deleteOne({ _id: newClient._id }).catch((cleanupError) => {
                    console.error("Error removing client of failed contract:", cleanupError);
                });
            }
            throw error;
        }
        if (!vendor.linked) {
            const { id } = await params;
            await User.updateOne({ _id: vendor._id }, { $set: { clientId: id } });
        }
        return NextResponse.json({
            id: contract._id.toString(),
            ...(newClient ? { clientId: newClient._id.toString() } : {}),
        }, { status: 201 });
    } catch (error) {
        console.error("Error creating enterprise contract:", error);
        return NextResponse.json({ error: "No se pudo crear el contrato." }, { status: 500 });
    }
}
