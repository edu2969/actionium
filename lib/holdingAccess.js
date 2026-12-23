import mongoose from "mongoose";
import { auth } from "@/app/utils/auth";
import { USER_ROLE } from "@/app/utils/constants";
import { connectMongoDB } from "@/lib/mongodb";
import Holding from "@/models/holdings";
import Contract from "@/models/contract";
import User from "@/models/user";

export async function holdingAccess() {
    const session = await auth();
    if (!session?.user?.id) return { error: "No autorizado.", status: 401 };
    if (session.user.role !== USER_ROLE.holding) return { error: "Acceso denegado.", status: 403 };
    await connectMongoDB();
    const enterpriseIds = (await Holding.distinct("enterpriseIds", { userId: session.user.id })).map(String);
    return { enterpriseIds };
}

export async function holdingContractAccess(id) {
    const access = await holdingAccess();
    if (access.error) return access;
    if (!mongoose.isValidObjectId(id)) return { error: "Contrato inválido.", status: 400 };
    const contract = await Contract.findById(id);
    if (!contract) return { error: "Contrato no encontrado.", status: 404 };
    const vendor = contract.providerEnterpriseId ? null : await User.findById(contract.vendorId).lean();
    const enterpriseId = (contract.providerEnterpriseId ?? vendor?.clientId)?.toString();
    if (!enterpriseId || !access.enterpriseIds.includes(enterpriseId)) {
        return { error: "Contrato fuera del holding.", status: 403 };
    }
    return { ...access, contract, enterpriseId };
}
