import { connectMongoDB } from "@/lib/mongodb";
import Contract from "@/models/contract";
import Client from "@/models/client";
import User from "@/models/user";
import Holding from "@/models/holdings";
import { auth } from "@/app/utils/auth";
import { USER_ROLE } from "@/app/utils/constants";
import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { calculateContractProfitability } from "@/lib/contractProfitability";

export async function GET(req) {
    console.log("getContracts...");
    await connectMongoDB();
    
    const url = new URL(req.url);
    const clientIds = url.searchParams.get("clientIds");
    
    let query = {};
    if (clientIds) {
        const clientIdArray = clientIds.split(',').map(id => new mongoose.Types.ObjectId(id.trim()));
        query = { clientId: { $in: clientIdArray } };
    }
    
    const contracts = await Contract.find(query);

    const decoratedContracts = await Promise.all(contracts.map(async (c) => {
        const cliente = await Client.findById(c.clientId);
        return {
            _id: c._id,
            clientImg: cliente?.imgLogo ?? '',
            clientName: cliente?.name ?? '',
            identifier: c.identifier,
            title: c.title,
            contractType: c.contractType ?? null,
            purchaseOrderUrl: c.purchaseOrderUrl ?? null,
            dispatchGuideUrl: c.dispatchGuideUrl ?? null,
            status: c.status,
            currency: c.currency,
            netAmount: c.netAmount,
            rentability: calculateContractProfitability(c.netAmount, c.currency),
            termsOfPayment: c.termsOfPayment,
        };
    }));

    return NextResponse.json({ contracts: decoratedContracts });
}

export async function POST(req) {
    const session = await auth();
    if (!session?.user?.id) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await req.json();
    if (!["SERVICIO", "ARRIENDO", "VENTA"].includes(body.contractType)) {
        return NextResponse.json({ error: "Selecciona un tipo de contrato válido." }, { status: 400 });
    }
    await connectMongoDB();
    if (session.user.role === USER_ROLE.holding) {
        if (
            !mongoose.isValidObjectId(body.vendorId) ||
            (body.enterpriseId && !mongoose.isValidObjectId(body.enterpriseId))
        ) {
            return NextResponse.json({ error: "Empresa o vendedor inválido." }, { status: 403 });
        }
        const vendor = await User.findById(body.vendorId, { clientId: 1 }).lean();
        const enterpriseId = vendor?.clientId?.toString();
        if (
            !enterpriseId ||
            (body.enterpriseId && body.enterpriseId !== enterpriseId) ||
            !await Holding.exists({ userId: session.user.id, enterpriseIds: enterpriseId })
        ) {
            return NextResponse.json({ error: "El vendedor no pertenece a una empresa del holding." }, { status: 403 });
        }
        body.providerEnterpriseId = enterpriseId;
    } else if (body.enterpriseId) {
        return NextResponse.json({ error: "Empresa inválida." }, { status: 403 });
    } else {
        delete body.providerEnterpriseId;
    }
    delete body.enterpriseId;
    delete body.purchaseOrderUrl;
    delete body.purchaseOrderName;
    delete body.dispatchGuideUrl;
    delete body.dispatchGuideName;
    if (session.user.role === USER_ROLE.holding) {
        body.netAmount = 0;
        body.equipmentDetailsManaged = true;
    } else {
        delete body.equipmentDetailsManaged;
    }
    const contract = new Contract(body);    
    const contractCount = await Contract.countDocuments();
    contract.identifier = contractCount + 1;
    contract.createdAt = new Date();
    await contract.save();
    return NextResponse.json(contract);
}
