import type { DocumentUnit } from "./fold-units.mjs";

export type PatientSection = "overview" | "expect" | "care" | "medicines" | "warning" | "followup";
export type PatientDraft = Record<PatientSection, string>;
export interface HandoutSection { key: PatientSection; label: string; text: string }
export function patientDraft(units: readonly DocumentUnit[]): PatientDraft;
export function patientHandoutHtml(language: string, title: string, sections: readonly HandoutSection[]): string;
