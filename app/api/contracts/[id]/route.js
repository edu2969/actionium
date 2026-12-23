import { NextResponse } from "next/server";
import { connectMongoDB } from "@/lib/mongodb";
import Contract from "@/models/contract";

export async function POST(req, { params }) {
    const body = await req.json();
    if (!["SERVICIO", "ARRIENDO", "VENTA"].includes(body.contractType)) {
        return NextResponse.json({ error: "Selecciona un tipo de contrato válido." }, { status: 400 });
    }
    delete body.purchaseOrderUrl;
    delete body.purchaseOrderName;
    delete body.dispatchGuideUrl;
    delete body.dispatchGuideName;
    const { id } = await params;
    await connectMongoDB();
    console.log("Updating contract...", id, body);
    delete body.equipmentDetailsManaged;
    delete body.providerEnterpriseId;
    const resp = await Contract.findOneAndUpdate({ _id: id, equipmentDetailsManaged: { $ne: true } }, body, {
        new: true,
        runValidators: true,
    });
    return resp
        ? NextResponse.json(resp)
        : NextResponse.json({ error: "Contract not found" }, { status: 404 });
}

export async function GET(req, { params }) {
    const { id } = await params;
    console.log("getContratoById...", id);
    await connectMongoDB();
    const contrato = await Contract.find({ _id: id });
    return NextResponse.json(contrato.length ? { contract: contrato[0] } : ("Contrato " + params + " not found", {
        status: 400,
    }));
}
