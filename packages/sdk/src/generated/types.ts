/** Generated from apps/api/openapi.json by scripts/generate.ts. Do not edit. */
export interface paths {
    "/v1/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Whether the API and its database answer */
        get: operations["getHealth"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Who is signed in */
        get: operations["getSession"];
        put?: never;
        /** Sign in */
        post: operations["signIn"];
        /** Sign out */
        delete: operations["signOut"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/api-keys": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The API keys, revoked ones included */
        get: operations["listApiKeys"];
        put?: never;
        /** Create an API key; the answer shows it once */
        post: operations["createApiKey"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/api-keys/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Revoke an API key, at once and for good */
        delete: operations["revokeApiKey"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/webhooks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Where events are sent */
        get: operations["listWebhooks"];
        put?: never;
        /**
         * Send events to an address; the answer shows the signing secret once
         * @description Messages follow the Standard Webhooks specification: the headers webhook-id, webhook-timestamp and webhook-signature, and a JSON body with type, timestamp and data. A message can arrive more than once and in any order. Its webhook-id stays the same.
         */
        post: operations["createWebhook"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/webhooks/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Stop sending events to an address */
        delete: operations["removeWebhook"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/webhooks/{id}/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Send a test event */
        post: operations["testWebhook"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/webhook-deliveries": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** What was sent, with every attempt */
        get: operations["listWebhookDeliveries"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/webhook-deliveries/{id}/replay": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Send the same message again */
        post: operations["replayWebhookDelivery"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/shipments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The shipments behind a total, largest first
         * @description With a filter on mode or date, a shipment shows only the legs that match, so the rows add up to the group of the emissions report with the same filter.
         */
        get: operations["listShipments"];
        put?: never;
        /**
         * Create or correct a shipment, and calculate it
         * @description Send the whole shipment. The same content again changes nothing, so a retry is safe. A leg that is no longer listed is removed from the current totals.
         */
        post: operations["saveShipment"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/publications": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The ledger's history, newest first */
        get: operations["listPublications"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/shipments/{id}/lineage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Everything behind a shipment's numbers */
        get: operations["getLineage"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/emissions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Totals, now or at an earlier point */
        get: operations["getEmissions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/emissions/changes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** What changed between two reports, and why */
        get: operations["getChanges"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/factor-sets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The emission factor sets, with their sources and licences */
        get: operations["listFactorSets"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/calc-runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Recalculate a period with the factor sets in use now
         * @description Runs in the background. All changes are published together, so a report sees either none or all of them. Legs whose result is the same get no new entry.
         */
        post: operations["startCalcRun"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/calc-runs/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Progress and outcome of a recalculation */
        get: operations["getCalcRun"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/imports": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The imports, newest first */
        get: operations["listImports"];
        put?: never;
        /**
         * Import shipments from a CSV file
         * @description One row per leg, UTF-8, separated by commas, semicolons or tabs. Columns, in any order: shipment_ref, customer_ref, customer_name, origin, destination, leg_ref, mode, category, mass, mass_unit, mass_quality, distance, distance_unit, distance_basis, distance_quality, activity_date. Use the mode "hub" for a hub operation and leave its distance columns empty. The import runs in the background. A shipment with a faulty row is rejected as a whole and listed with its lines; the others are saved. Importing the same file again changes nothing.
         */
        post: operations["importFile"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/imports/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Progress and outcome of an import */
        get: operations["getImport"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/imports/{id}/errors": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The rows that were rejected, and why */
        get: operations["listImportErrors"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        Session: {
            /** Format: uuid */
            userId: string;
            email: string;
            /** Format: uuid */
            tenantId: string;
            tenantName: string;
            /** @enum {string} */
            role: "admin" | "analyst" | "auditor";
        };
        Error: {
            error: {
                code: string;
                message: string;
                requestId: string;
                issues?: {
                    path: string;
                    message: string;
                }[];
            };
        };
        Credentials: {
            /** Format: email */
            email: string;
            password: string;
        };
        CreatedApiKey: {
            /** Format: uuid */
            id: string;
            /** @description The key. It is shown here and never again */
            token: string;
        };
        NewApiKey: {
            name: string;
            /** @description ledger:read reads everything about shipments and totals; shipments:write sends shipments and files; calc-runs:write recalculates a period */
            scopes: ("ledger:read" | "shipments:write" | "calc-runs:write")[];
            /** @default null */
            expiresInDays: number | null;
        };
        ApiKeyList: {
            apiKeys: {
                /** Format: uuid */
                id: string;
                name: string;
                /** @description How the key begins, to recognise it */
                prefix: string;
                /** @description ledger:read reads everything about shipments and totals; shipments:write sends shipments and files; calc-runs:write recalculates a period */
                scopes: ("ledger:read" | "shipments:write" | "calc-runs:write")[];
                createdAt: string;
                expiresAt: string | null;
                /** @description To the minute */
                lastUsedAt: string | null;
                revokedAt: string | null;
                /** @enum {string} */
                status: "active" | "expired" | "revoked";
            }[];
        };
        CreatedWebhook: {
            /** Format: uuid */
            id: string;
            /** @description For checking signatures. Shown here only */
            secret: string;
        };
        NewWebhook: {
            /** @example https://example.com/plimsoll */
            url: string;
            events: ("publication.created" | "import.finished" | "calc_run.finished")[];
        };
        WebhookList: {
            webhooks: {
                /** Format: uuid */
                id: string;
                url: string;
                events: ("publication.created" | "import.finished" | "calc_run.finished")[];
                createdAt: string;
            }[];
        };
        DeliveryList: {
            deliveries: {
                /**
                 * Format: uuid
                 * @description The webhook-id that the receiver sees
                 */
                id: string;
                /** Format: uuid */
                webhookId: string;
                type: string;
                /** @enum {string} */
                status: "pending" | "delivered" | "failed";
                createdAt: string;
                nextAttemptAt: string | null;
                attempts: {
                    n: number;
                    at: string;
                    ms: number;
                    statusCode: number | null;
                    error: string | null;
                }[];
            }[];
            /**
             * Format: uuid
             * @description Send as `before` for more
             */
            next: string | null;
        };
        SavedShipment: {
            /** Format: uuid */
            id: string;
            revision: number;
            /** @description The publication this made, or null when nothing changed */
            seq: number | null;
            written: number;
            unchanged: number;
            /** @description Calculated now, without a factor that fits */
            refused: number;
            runHash: string | null;
        };
        ShipmentInput: {
            externalId: string;
            customer: {
                externalId: string;
                name: string;
            };
            origin: string;
            destination: string;
            legs: ({
                /** @enum {string} */
                kind: "transport";
                /** @description Your reference, unique within the shipment */
                id: string;
                /** @enum {string} */
                mode: "road" | "rail" | "sea" | "air" | "inland_waterway";
                /** @example hgv-non-refrigerated-all-diesel/articulated-over-33t/average-laden */
                category: string;
                mass: {
                    /** @example 18.5 */
                    value: string;
                    /** @enum {string} */
                    unit: "kg" | "tonne" | "short_ton";
                    /** @enum {string} */
                    quality: "primary" | "modelled" | "default";
                };
                distance: {
                    /** @example 18.5 */
                    value: string;
                    /** @enum {string} */
                    unit: "km" | "mile";
                    /** @enum {string} */
                    basis: "sfd" | "gcd" | "actual";
                    /** @enum {string} */
                    quality: "primary" | "modelled" | "default";
                };
                /**
                 * Format: date
                 * @example 2026-03-01
                 */
                activityDate: string;
            } | {
                /** @enum {string} */
                kind: "hub";
                id: string;
                category: string;
                mass: {
                    /** @example 18.5 */
                    value: string;
                    /** @enum {string} */
                    unit: "kg" | "tonne" | "short_ton";
                    /** @enum {string} */
                    quality: "primary" | "modelled" | "default";
                };
                /**
                 * Format: date
                 * @example 2026-03-01
                 */
                activityDate: string;
            })[];
        };
        ShipmentList: {
            seq: number;
            publishedAt: string | null;
            shipments: {
                /** Format: uuid */
                id: string;
                externalId: string;
                customer: {
                    externalId: string;
                    name: string;
                };
                origin: string;
                destination: string;
                firstDate: string;
                /**
                 * @description Fuel burnt, over the legs that have a number
                 * @example 974.047200
                 */
                ttwCo2eKg: string;
                /**
                 * @description Fuel burnt and produced. Null unless every leg has both
                 * @example 974.047200
                 */
                wtwCo2eKg: string | null;
                tonneKm: string;
                /**
                 * @description Grams of CO2e per tonne-km, from the total. Null when there is no total
                 * @example 101.16
                 */
                intensityG: string | null;
                legs: number;
                refused: number;
                withoutFuelProduction: number;
            }[];
            /** @description Send as `after` for more */
            next: string | null;
        };
        PublicationList: {
            publications: {
                seq: number;
                publishedAt: string;
                /** @enum {string} */
                reason: "shipment" | "recalculation" | "import";
                factorSetIds: string[];
                methodVersion: string;
                runHash: string;
                /** @description The whole ledger after this publication */
                total: {
                    /**
                     * @description Kilograms of CO2e
                     * @example 974.047200
                     */
                    ttwCo2eKg: string;
                    /**
                     * @description Kilograms of CO2e
                     * @example 974.047200
                     */
                    wtwCo2eKg: string | null;
                    legs: number;
                    refused: number;
                };
            }[];
            /** @description Send as `before` for more */
            next: number | null;
        };
        Lineage: {
            /** Format: uuid */
            id: string;
            externalId: string;
            seq: number;
            customer: {
                externalId: string;
                name: string;
            };
            origin: string;
            destination: string;
            /**
             * @description Null unless every leg has a total
             * @example 974.047200
             */
            wtwCo2eKg: string | null;
            legs: {
                leg: string;
                status: string;
                input: {
                    [key: string]: unknown;
                };
                tonneKm: string | null;
                distanceAdjustment: string | null;
                ttw: components["schemas"]["LineageAmount"];
                wtt: components["schemas"]["LineageAmount"];
                /**
                 * @description Kilograms of CO2e
                 * @example 974.047200
                 */
                wtwCo2eKg: string | null;
                quality: string | null;
                assumptions: string[];
                refusal: {
                    code: string;
                    message: string;
                } | null;
                methodVersion: string;
                inputHash: string | null;
                resultHash: string | null;
                publishedSeq: number;
                publishedAt: string;
            }[];
        };
        LineageAmount: {
            /**
             * @description Kilograms of CO2e
             * @example 974.047200
             */
            co2eKg: string;
            factor: {
                id: string;
                value: string;
                unit: string;
                validFrom: string;
                validTo: string | null;
                sourceRef: string;
                set: {
                    [key: string]: unknown;
                };
            };
        } | null;
        EmissionsReport: {
            /** @description Quote this number to get the same report */
            seq: number;
            publishedAt: string | null;
            total: {
                /**
                 * @description Fuel burnt, over the legs that have a number
                 * @example 974.047200
                 */
                ttwCo2eKg: string;
                /**
                 * @description Fuel burnt and produced. Null unless every leg has both
                 * @example 974.047200
                 */
                wtwCo2eKg: string | null;
                tonneKm: string;
                /**
                 * @description Grams of CO2e per tonne-km, from the total. Null when there is no total
                 * @example 101.16
                 */
                intensityG: string | null;
                legs: number;
                refused: number;
                withoutFuelProduction: number;
            };
            groups: {
                key: string;
                label: string;
                /**
                 * @description Fuel burnt, over the legs that have a number
                 * @example 974.047200
                 */
                ttwCo2eKg: string;
                /**
                 * @description Fuel burnt and produced. Null unless every leg has both
                 * @example 974.047200
                 */
                wtwCo2eKg: string | null;
                tonneKm: string;
                /**
                 * @description Grams of CO2e per tonne-km, from the total. Null when there is no total
                 * @example 101.16
                 */
                intensityG: string | null;
                legs: number;
                refused: number;
                withoutFuelProduction: number;
            }[];
        };
        ChangeReport: {
            fromSeq: number;
            toSeq: number;
            changedLegs: number;
            /**
             * @description Kilograms of CO2e
             * @example 974.047200
             */
            ttwDeltaKg: string;
            /** @description All changed legs by cause; the lines add up to the difference */
            summary: {
                causes: ("added" | "removed" | "activity_corrected" | "factor_changed" | "method_changed" | "shipment_details_changed")[];
                legs: number;
                /**
                 * @description Kilograms of CO2e
                 * @example 974.047200
                 */
                ttwDeltaKg: string;
            }[];
            changes: {
                /** Format: uuid */
                shipmentId: string;
                shipment: string;
                leg: string;
                causes: ("added" | "removed" | "activity_corrected" | "factor_changed" | "method_changed" | "shipment_details_changed")[];
                before: components["schemas"]["ChangeSide"];
                after: components["schemas"]["ChangeSide"];
                /**
                 * @description Kilograms of CO2e
                 * @example 974.047200
                 */
                ttwDeltaKg: string;
            }[];
        };
        ChangeSide: {
            status: string;
            /**
             * @description Kilograms of CO2e
             * @example 974.047200
             */
            ttwCo2eKg: string | null;
            /**
             * @description Kilograms of CO2e
             * @example 974.047200
             */
            wttCo2eKg: string | null;
            ttwFactorId: string | null;
            wttFactorId: string | null;
            methodVersion: string;
        } | null;
        FactorSets: {
            factorSets: {
                id: string;
                family: string;
                current: boolean;
                factors: number;
                details: {
                    [key: string]: unknown;
                };
            }[];
        };
        Period: {
            /**
             * Format: date
             * @description First activity date
             * @example 2026-03-01
             */
            from: string;
            /**
             * Format: date
             * @description Activity dates before this day
             * @example 2026-03-01
             */
            to: string;
        };
        CalcRun: {
            /** Format: uuid */
            id: string;
            from: string;
            to: string;
            /** @enum {string} */
            status: "queued" | "running" | "succeeded" | "failed";
            factorSetIds: string[];
            calculated: number;
            written: number;
            /** @description The publication this made; null when nothing changed, or not finished */
            seq: number | null;
            runHash: string | null;
            error: string | null;
        };
        ImportList: {
            imports: components["schemas"]["Import"][];
            /**
             * Format: uuid
             * @description Send as `before` for more
             */
            next: string | null;
        };
        Import: {
            /** Format: uuid */
            id: string;
            createdAt: string;
            fileName: string;
            /** @enum {string} */
            status: "receiving" | "queued" | "running" | "succeeded" | "failed";
            sha256: string | null;
            ignoredColumns: string[];
            rows: number;
            /** @description Shipments created or corrected */
            saved: number;
            unchanged: number;
            /** @description Shipments with a faulty row */
            rejected: number;
            /** @description Saved, without a factor that fits */
            refusedLegs: number;
            errors: number;
            error: string | null;
        };
        ImportErrors: {
            errors: {
                n: number;
                /** @description Where the row ends in the file */
                line: number;
                column: string | null;
                message: string;
            }[];
            /** @description Send as `after` for more */
            next: number | null;
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    getHealth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Both answer */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** @enum {string} */
                        status: "ok";
                    };
                };
            };
        };
    };
    getSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The session */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
        };
    };
    signIn: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Email and password */
        requestBody: {
            content: {
                "application/json": components["schemas"]["Credentials"];
            };
        };
        responses: {
            /** @description Signed in; the session is in a cookie */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
            /** @description Unknown address or wrong password */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Too many attempts for this address */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    signOut: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Signed out */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listApiKeys: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Newest first */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApiKeyList"];
                };
            };
            /** @description Only an administrator may do this */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createApiKey: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description What it is for */
        requestBody: {
            content: {
                "application/json": components["schemas"]["NewApiKey"];
            };
        };
        responses: {
            /** @description Created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreatedApiKey"];
                };
            };
            /** @description Only an administrator may do this */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    revokeApiKey: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Revoked */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Only an administrator may do this */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description No such key */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listWebhooks: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Newest first */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WebhookList"];
                };
            };
            /** @description Only an administrator may do this */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createWebhook: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Where to send what */
        requestBody: {
            content: {
                "application/json": components["schemas"]["NewWebhook"];
            };
        };
        responses: {
            /** @description Created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreatedWebhook"];
                };
            };
            /** @description Only an administrator may do this */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description There are too many already */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    removeWebhook: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Removed */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Only an administrator may do this */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description No such webhook */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    testWebhook: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The delivery */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                    };
                };
            };
            /** @description Only an administrator may do this */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description No such webhook */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listWebhookDeliveries: {
        parameters: {
            query?: {
                before?: string;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Newest first */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DeliveryList"];
                };
            };
            /** @description Only an administrator may do this */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    replayWebhookDelivery: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description It will be sent */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                    };
                };
            };
            /** @description Only an administrator may do this */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description No such delivery */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description It is still being delivered, or the webhook was removed */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listShipments: {
        parameters: {
            query?: {
                /** @description A publication number from an earlier report */
                seq?: number | null;
                /** @description The ledger as it stood at this moment */
                as_of?: string;
                /** @description Your reference for the customer */
                customer?: string;
                lane?: string;
                mode?: "road" | "rail" | "sea" | "air" | "inland_waterway" | "hub";
                /** @description First activity date */
                from?: string;
                /** @description Activity dates before this day */
                to?: string;
                /** @description `next` from the previous page */
                after?: string;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description One page */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShipmentList"];
                };
            };
            /** @description No such publication */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    saveShipment: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description The shipment */
        requestBody: {
            content: {
                "application/json": components["schemas"]["ShipmentInput"];
            };
        };
        responses: {
            /** @description Saved */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SavedShipment"];
                };
            };
            /** @description Not a valid shipment */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The role may not write */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listPublications: {
        parameters: {
            query?: {
                /** @description `next` from the previous page */
                before?: number | null;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description One page */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PublicationList"];
                };
            };
        };
    };
    getLineage: {
        parameters: {
            query?: {
                /** @description A publication number from an earlier report */
                seq?: number | null;
                /** @description The ledger as it stood at this moment */
                as_of?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Inputs, method, factors and sources for each leg */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Lineage"];
                };
            };
            /** @description No such shipment at that point */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getEmissions: {
        parameters: {
            query?: {
                /** @description A publication number from an earlier report */
                seq?: number | null;
                /** @description The ledger as it stood at this moment */
                as_of?: string;
                group_by?: "customer" | "lane" | "mode" | "month";
                /** @description First activity date */
                from?: string;
                /** @description Activity dates before this day */
                to?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Totals and groups */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EmissionsReport"];
                };
            };
            /** @description No such publication */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getChanges: {
        parameters: {
            query?: {
                from_seq?: number | null;
                from_as_of?: string;
                to_seq?: number | null;
                to_as_of?: string;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The changed legs, largest difference first */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ChangeReport"];
                };
            };
            /** @description No such publication */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listFactorSets: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description All sets, replaced ones included */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FactorSets"];
                };
            };
        };
    };
    startCalcRun: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Activity dates */
        requestBody: {
            content: {
                "application/json": components["schemas"]["Period"];
            };
        };
        responses: {
            /** @description Started */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                    };
                };
            };
            /** @description The role may not write */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getCalcRun: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The run */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CalcRun"];
                };
            };
            /** @description No such run */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listImports: {
        parameters: {
            query?: {
                /** @description `next` from the previous page */
                before?: string;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description One page */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ImportList"];
                };
            };
        };
    };
    importFile: {
        parameters: {
            query?: {
                /** @description Shown in the list of imports */
                file_name?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "text/csv": string;
            };
        };
        responses: {
            /** @description Received */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                    };
                };
            };
            /** @description The file cannot be used */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The role may not write */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Not CSV */
            415: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getImport: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The import */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Import"];
                };
            };
            /** @description No such import */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listImportErrors: {
        parameters: {
            query?: {
                after?: number | null;
                limit?: number;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Errors */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ImportErrors"];
                };
            };
            /** @description No such import */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
}
