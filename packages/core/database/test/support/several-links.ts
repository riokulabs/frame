// A service that runs on several devices, and the table with these links.
import type { Field } from "@unpublished/schema";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";

/** From another program: SHA-256 of `["many","service","devices"]` and of `["many","service","csat_rooms"]`. */
export const ofDevices = "sys_many_service_115365a8f5";
export const ofRooms = "sys_many_service_0ba7adf45f";

const several = { type: "relation", many: true, global: false, onDelete: "restrict", personal: false } as const;
export const devices: Field = { ...app("fld_devices"), name: "devices", target: app("col_device"), ...several };
/** The plugin csat adds it. */
export const rooms: Field = { ...csat("fld_cs_rooms"), name: "csat_rooms", target: app("col_device"), ...several };
export const label: Field = { ...app("fld_label"), name: "label", type: "integer", required: false, unique: false };
export const device = realCollection(app("col_device"), "device", [label]);
export const service = (...fields: Field[]) => realCollection(app("col_service"), "service", [label, ...fields]);
