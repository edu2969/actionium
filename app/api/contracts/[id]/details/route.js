import mongoose from "mongoose";
import { NextResponse } from "next/server";
import { holdingContractAccess } from "@/lib/holdingAccess";
import Contract from "@/models/contract";
import ContractDetail from "@/models/contractDetail";
import Equipment from "@/models/equipment";
import EquipmentPrice from "@/models/equipmentPrice";
import ClientEquipmentPrice from "@/models/clientEquipmentPrice";

export async function GET(req, { params }) {
    try {
        const { id } = await params;
        const access = await holdingContractAccess(id);
        if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
        const url = new URL(req.url);
        const equipmentId = url.searchParams.get("equipmentId");
        const service = url.searchParams.get("service")?.trim().toUpperCase();
        if (equipmentId || service) {
            if (!mongoose.isValidObjectId(equipmentId) || !service) {
                return NextResponse.json({ error: "Equipo o servicio inválido." }, { status: 400 });
            }
            if (!await Equipment.exists({ _id: equipmentId, ownerIds: { $in: access.enterpriseIds } })) {
                return NextResponse.json({ error: "Equipo no disponible." }, { status: 404 });
            }
            const key = { enterpriseId: access.enterpriseId, equipmentId, service, currency: access.contract.currency };
            const [clientPrice, generalPrice] = await Promise.all([
                ClientEquipmentPrice.findOne({ ...key, clientId: access.contract.clientId }).sort({ createdAt: -1, _id: -1 }).lean(),
                EquipmentPrice.findOne(key).lean(),
            ]);
            return NextResponse.json({ price: clientPrice?.price ?? generalPrice?.price ?? null });
        }
        const details = await ContractDetail.find({ contractId: id }).sort({ createdAt: 1 }).lean();
        return NextResponse.json({ details });
    } catch (error) {
        console.error("Error loading contract details:", error);
        return NextResponse.json({ error: "No se pudieron cargar los detalles." }, { status: 500 });
    }
}

export async function POST(req, { params }) {
    let session;
    try {
        const { id } = await params;
        const access = await holdingContractAccess(id);
        if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
        const body = await req.json();
        const service = typeof body.service === "string" ? body.service.trim().toUpperCase() : "";
        if (!mongoose.isValidObjectId(body.equipmentId) ||
            (body.id && !mongoose.isValidObjectId(body.id)) ||
            !service || service.length > 100 ||
            (access.contract.contractType !== "SERVICIO" && service !== access.contract.contractType) ||
            typeof body.price !== "number" || !Number.isFinite(body.price) || body.price < 0) {
            return NextResponse.json({ error: "Revisa el equipo, servicio y precio." }, { status: 400 });
        }
        if (!await Equipment.exists({ _id: body.equipmentId, ownerIds: { $in: access.enterpriseIds } })) {
            return NextResponse.json({ error: "Equipo no disponible." }, { status: 404 });
        }
        session = await mongoose.startSession();
        let detail;
        await session.withTransaction(async () => {
            if (body.id) {
                detail = await ContractDetail.findOneAndUpdate(
                    { _id: body.id, contractId: id },
                    { $set: { equipmentId: body.equipmentId, service, price: body.price } },
                    { new: true, runValidators: true, session }
                );
                if (!detail) throw new Error("DETAIL_NOT_FOUND");
            } else {
                [detail] = await ContractDetail.create([{ contractId: id, equipmentId: body.equipmentId, service, price: body.price }], { session });
            }
            const key = { enterpriseId: access.enterpriseId, equipmentId: body.equipmentId, service, currency: access.contract.currency };
            await EquipmentPrice.updateOne(key, { $set: { price: body.price } }, { upsert: true, runValidators: true, session });
            await ClientEquipmentPrice.create([{ ...key, clientId: access.contract.clientId, contractId: id, detailId: detail._id, price: body.price }], { session });
            const totals = await ContractDetail.aggregate([
                { $match: { contractId: new mongoose.Types.ObjectId(id) } },
                { $group: { _id: null, total: { $sum: "$price" } } },
            ]).session(session);
            const updated = await Contract.updateOne(
                { _id: id, clientId: access.contract.clientId, vendorId: access.contract.vendorId, providerEnterpriseId: access.contract.providerEnterpriseId ?? null, currency: access.contract.currency, contractType: access.contract.contractType },
                { $set: { netAmount: totals[0]?.total ?? 0, equipmentDetailsManaged: true, providerEnterpriseId: access.enterpriseId } }, { session }
            );
            if (!updated.matchedCount) throw new Error("CONTRACT_CHANGED");
        });
        return NextResponse.json({ detail });
    } catch (error) {
        if (error.message === "DETAIL_NOT_FOUND") return NextResponse.json({ error: "Detalle no encontrado." }, { status: 404 });
        if (error.message === "CONTRACT_CHANGED") return NextResponse.json({ error: "El contrato cambió; vuelve a cargarlo." }, { status: 409 });
        console.error("Error saving contract detail:", error);
        return NextResponse.json({ error: "No se pudo guardar el detalle. Verifica que MongoDB admita transacciones." }, { status: 500 });
    } finally {
        if (session) await session.endSession();
    }
}

export async function DELETE(req, { params }) {
    let session;
    try {
        const { id } = await params;
        const access = await holdingContractAccess(id);
        if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
        const detailId = new URL(req.url).searchParams.get("detailId");
        if (!mongoose.isValidObjectId(detailId)) return NextResponse.json({ error: "Detalle inválido." }, { status: 400 });
        session = await mongoose.startSession();
        await session.withTransaction(async () => {
            const deleted = await ContractDetail.findOneAndDelete({ _id: detailId, contractId: id }, { session });
            if (!deleted) throw new Error("DETAIL_NOT_FOUND");
            const totals = await ContractDetail.aggregate([
                { $match: { contractId: new mongoose.Types.ObjectId(id) } },
                { $group: { _id: null, total: { $sum: "$price" } } },
            ]).session(session);
            const updated = await Contract.updateOne(
                { _id: id, clientId: access.contract.clientId, vendorId: access.contract.vendorId, providerEnterpriseId: access.contract.providerEnterpriseId ?? null, currency: access.contract.currency, contractType: access.contract.contractType },
                { $set: { netAmount: totals[0]?.total ?? 0, equipmentDetailsManaged: true, providerEnterpriseId: access.enterpriseId } }, { session }
            );
            if (!updated.matchedCount) throw new Error("CONTRACT_CHANGED");
        });
        return NextResponse.json({ ok: true });
    } catch (error) {
        if (error.message === "DETAIL_NOT_FOUND") return NextResponse.json({ error: "Detalle no encontrado." }, { status: 404 });
        if (error.message === "CONTRACT_CHANGED") return NextResponse.json({ error: "El contrato cambió; vuelve a cargarlo." }, { status: 409 });
        console.error("Error deleting contract detail:", error);
        return NextResponse.json({ error: "No se pudo eliminar el detalle." }, { status: 500 });
    } finally {
        if (session) await session.endSession();
    }
}
