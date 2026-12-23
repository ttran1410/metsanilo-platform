import { env } from "@/lib/env";
import Link from "next/link";
import { AdminRouteFrame } from "../../route-frame";
import { adminContext, hasAdminPermission } from "../../portal-auth";
import { ProductCreateView } from "./product-create-view";

export const dynamic = "force-dynamic";

export default async function ProductCreatePage() { await adminContext(); for (const permission of ["catalog.product.write", "catalog.package.write"] as const) if (!(await hasAdminPermission(permission))) return <AdminRouteFrame permission={permission}><div /></AdminRouteFrame>; return <AdminRouteFrame><main className="shell pb-10"><div className="admin-page-heading"><Link className="back-link" href="/admin/products">← Product listing</Link><p className="eyebrow">CATALOG INTAKE</p><h1>New product</h1><p>Create a product first, then manage packages and media from its detail workspace.</p></div><ProductCreateView enforced={env().SHARED_SEASONS_ENFORCED} /></main></AdminRouteFrame>; }
