type ClientItemListType = {
    id: string,
    _id: string,
    imgLogo: string,
    name: string,
    email: string
}

type ClientFormType = {
    id: string | undefined,
    name: string,
    completeName: string,
    identificationId: string,
    identificationType: string,
    orderDocumentType: 'OC' | 'HES' | 'EDP',
    email: string,
    address: string,
    imgLogo: string
}

type UserListType = {
    id: string,
    avatarImg: string | null,
    clientImg: string | null,
    email: string,
    name: string,
    role: number
}

type UserFormType = {
    id: string | undefined,
    _id: string,
    name: string,
    email: string,
    password: string,
    role: string,
    rut: string,
    gener: string | null,
    birthDate: Date,    
    avatarImg: string | null,
}

type ContractItemListType = {
    id: string,
    _id: string,
    clientImg: string,
    clientName: string,
    identifier: number,
    title: string,
    status: number,
    currency: string,
    netAmount: number,
    rentability: number | null,
    termsOfPayment: string
}

type ContractFormType = {
    id: string | undefined,
    title: string,
    clientId: string | null,
    vendorId: string | null,
    status: string,
    currency: string | null,
    netAmount: number,
    termsOfPayment: string | null   
}

type ProjectItemListType = {
    id: string,
    identifier: number,
    clientImg: string,
    clientName: string,
    contractId: string,
    projectType: number,                
    title: string,
    status: number,
    progress: number,
    rentability: number,
    kickOff: Date,
    end: Date,
}

type ProjectFormType = {
    id: string | undefined,
    projectType: number,
    contractId: string,
    clientId: string,
    title: string,
    status: number,
    kickOff: Date,
    end: Date
}

type SprintView = {
    lastUpdate: Date,
    endDate: Date | null,
    estimatedEndDate: Date | null,
    progress: number,
    sprints: SprintItemView[],
}

type SprintItemView = {
    title: string,
    taskIndexFrom: string,
    taskIndexTo: string,
    startDate: Date,
    endDate: Date,
    percentaje: number,
}

type TaskItemListType = {
    id: string,
    asignedToImg: string,
    identifier: number,
    taskType: number,
    title: string,
    status: number,
    weight: number,
    estimatedWeight: number,
    startDate: Date,
    endDate: Date,
    progress: number,
    updatedAt: Date,
    todos: TodoType[],
}

type TodoType = {
    finishedAt: Date | null,
    title: string,
    hours: number,
}

type TaskFormType = {
    id: string | undefined,
    projectId: string,
    priority: number,
    title: string,
    asignedTo: string | null,
    taskType: number | null,
    status: number,
    description: string,
    weight: number,
    estimatedWeight: number,
    startDate: Date | null,
    endDate: Date | null,
    todos: TodoFormType[],
    logs: LogFromType[],
}

type TodoFormType = {
    finishedAt: Date | null,
    title: string,
    hours: number,
}

type LogFromType = {
    collaboratorId: string,
    date: Date,
    entry: string,
}

type IBIToolStorage = {
    date: Date,
    value: number,
}


// types/dashboard.ts
import { Types } from 'mongoose';

// ============================================
// TIPOS PARA LA RESPUESTA DEL API
// ============================================

// Notificación de contrato
export type ContractType = 'SERVICIO' | 'ARRIENDO' | 'VENTA';
export type OrderDocumentType = 'OC' | 'HES' | 'EDP';

export interface ContractNotification {
    type: string;
    message: string;
}

// Contrato en la respuesta
export interface DashboardContract {
    id: string;
    name: string;
    status: 'active' | 'pending' | 'completed' | 'suspended' | 'expired' | 'cancelled';
    profitability: number | null;
    netAmount: number;
    currency: string;
    contractType: ContractType | null;
    orderDocumentType: OrderDocumentType;
    purchaseOrderUrl: string | null;
    purchaseOrderName: string | null;
    dispatchGuideUrl: string | null;
    dispatchGuideName: string | null;
    notifications: ContractNotification[];
    notificationCount: number;
}

export interface ClientPreferences {
    archived: boolean;
}

export interface ClientPreferencesResponse {
    preferencesByClientId: Record<string, ClientPreferences>;
}

// Cliente en la respuesta
export interface DashboardClient {
    id: string;
    nodeId?: string;
    parentEnterpriseId?: string;
    relatedClients?: DashboardClient[];
    name: string;
    completeName?: string;
    identificationId?: string;
    email?: string;
    address?: string;
    type: 'client';
    archived: boolean;
    health: number;
    alerts: string[];
    logo: string;
    revenue: number;
    growth: number;
    contracts: DashboardContract[];
    enterpriseContractCount?: number;
}

// Compañía central en la respuesta
export interface DashboardCentral {
    id: string;
    name?: string;
    type: 'company' | 'contract' | 'central' | 'client';
    health: number;
    power: number;
    efficiency: number;
    logo: string;
}

// Respuesta completa del dashboard
export interface DashboardResponse {
    central: DashboardCentral;
    viewerRole?: number;
    clients: DashboardClient[];
}

// ============================================
// TIPOS PARA LOS DATOS DE MONGODB (LEAN)
// ============================================

// Documento de Cliente (lean)
export interface LeanClient {
    _id: Types.ObjectId;
    name: string;
    imgLogo?: string;
    orderDocumentType?: OrderDocumentType;
    archived?: boolean;
    preferences?: ClientPreferences;
    [key: string]: any;
}

// Documento de Contrato (lean)
export interface LeanContract {
    _id: Types.ObjectId;
    clientId: Types.ObjectId;
    vendorId?: Types.ObjectId;
    providerEnterpriseId?: Types.ObjectId | null;
    title: string;
    identifier: number;
    status: number;
    netAmount: number;
    currency?: string;
    balance?: number;
    contractType?: ContractType | null;
    purchaseOrderUrl?: string | null;
    purchaseOrderName?: string | null;
    dispatchGuideUrl?: string | null;
    dispatchGuideName?: string | null;
    [key: string]: any;
}

// Documento de Proyecto (lean)
export interface LeanProject {
    _id: Types.ObjectId;
    contractId: Types.ObjectId;
    netAmount?: number;
    rentability?: number;
    [key: string]: any;
}

// Documento de Tarea (lean)
export interface LeanTask {
    _id: Types.ObjectId;
    projectId: Types.ObjectId;
    priority: number;
    taskType: number;
    status: number;
    assignedTo?: Types.ObjectId;
    weight?: number;
    estimatedWeight?: number;
    title?: string;
    description?: string;
    logs?: Array<{
        collaboratorId: Types.ObjectId;
        date: Date;
        entry: string;
        hours?: number;
    }>;
    todos?: Array<{
        finishedAt?: Date;
        title: string;
        hours: number;
    }>;
    startDate?: Date;
    endDate?: Date;
    progress?: number;
    hours?: number;
    createdAt?: Date;
    updatedAt?: Date;
    __v?: number;
}

// ============================================
// TIPOS INTERNOS PARA EL PROCESAMIENTO
// ============================================

// Tarea procesada con datos calculados
export interface ProcessedTask {
    id: Types.ObjectId;
    title: string;
    status: number;
    progress: number;
    hours: number;
    completed: boolean;
    endDate?: Date;
}

// Proyecto procesado con tareas
export interface ProcessedProject {
    _id: Types.ObjectId;
    contractId: Types.ObjectId;
    progress: number;
    totalHours: number;
    rentability: number;
    tasks: ProcessedTask[];
    [key: string]: any;
}

// Contrato procesado
export interface ProcessedContract {
    id: string;
    name: string;
    status: 'active' | 'pending' | 'completed' | 'suspended' | 'expired' | 'cancelled';
    profitability: number | null;
    netAmount: number;
    currency: string;
    contractType: ContractType | null;
    orderDocumentType: OrderDocumentType;
    purchaseOrderUrl: string | null;
    purchaseOrderName: string | null;
    dispatchGuideUrl: string | null;
    dispatchGuideName: string | null;
    notifications: ContractNotification[];
    notificationCount: number;
}

// Cliente procesado
export interface ProcessedClient {
    id: string;
    type: 'client';
    archived: boolean;
    health: number;
    alerts: string[];
    logo: string;
    revenue: number;
    growth: number;
    contracts: ProcessedContract[];
}