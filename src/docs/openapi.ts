export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "SynTime HRIS & Attendance API",
    version: "1.0.0",
    description:
      "REST API for SynTime Workforce, Geofenced Attendance, Schedules, Requests, Payslips, RBAC, and System Settings.",
  },
  servers: [
    {
      url: "http://localhost:5000",
      description: "Local Development Server",
    },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    "/api/health": {
      get: {
        tags: ["Health"],
        summary: "API liveness check",
        security: [],
        responses: { "200": { description: "API is running" } },
      },
    },
    "/api/health/db": {
      get: {
        tags: ["Health"],
        summary: "Database readiness check",
        security: [],
        responses: {
          "200": { description: "Database is healthy" },
          "503": { description: "Database unavailable" },
        },
      },
    },
    "/api/auth/login": {
      post: {
        tags: ["Auth"],
        summary: "Sign in and obtain JWT + permissions",
        security: [],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email", "password"],
                properties: {
                  email: { type: "string", format: "email" },
                  password: { type: "string" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "Authenticated user, roles, permissions, and JWT" },
          "401": { description: "Invalid credentials" },
        },
      },
    },
    "/api/auth/me": {
      get: {
        tags: ["Auth"],
        summary: "Verify current JWT and return fresh user profile & permissions",
        responses: { "200": { description: "Current authenticated user" } },
      },
    },
    "/api/dashboard/admin": {
      get: {
        tags: ["Dashboard"],
        summary: "Admin dashboard metrics & 7-day attendance trends",
        responses: { "200": { description: "Admin summary metrics" } },
      },
    },
    "/api/dashboard": {
      get: {
        tags: ["Dashboard"],
        summary: "Employee mobile dashboard summary",
        responses: { "200": { description: "Employee summary metrics" } },
      },
    },
    "/api/employees": {
      get: {
        tags: ["Employees"],
        summary: "List employees with pagination, search, status & department filter",
        responses: { "200": { description: "Paginated employee list with summary" } },
      },
      post: {
        tags: ["Employees"],
        summary: "Create a new employee",
        responses: { "201": { description: "Employee created" } },
      },
    },
    "/api/schedules": {
      get: {
        tags: ["Schedules"],
        summary: "List schedules with pagination, date range, and status filter",
        responses: { "200": { description: "Paginated schedule list" } },
      },
      post: {
        tags: ["Schedules"],
        summary: "Create a single schedule entry",
        responses: { "201": { description: "Schedule created" } },
      },
    },
    "/api/schedules/bulk": {
      post: {
        tags: ["Schedules"],
        summary: "Bulk generate schedules for multiple employees across a date range",
        responses: { "201": { description: "Bulk schedules generated" } },
      },
    },
    "/api/attendances": {
      get: {
        tags: ["Attendances"],
        summary: "List attendance records with pagination and summary",
        responses: { "200": { description: "Paginated attendances" } },
      },
    },
    "/api/attendances/clock-in": {
      post: {
        tags: ["Attendances"],
        summary: "Employee geofenced clock-in",
        responses: { "201": { description: "Clock-in recorded" } },
      },
    },
    "/api/attendances/clock-out": {
      post: {
        tags: ["Attendances"],
        summary: "Employee geofenced clock-out",
        responses: { "200": { description: "Clock-out recorded" } },
      },
    },
    "/api/requests": {
      get: {
        tags: ["Requests"],
        summary: "List employee leave/permission/correction requests",
        responses: { "200": { description: "Paginated requests" } },
      },
    },
    "/api/requests/{id}/review": {
      patch: {
        tags: ["Requests"],
        summary: "Approve or reject a request (automatically syncs approved leave/permission to schedules)",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
        ],
        responses: { "200": { description: "Request reviewed" } },
      },
    },
    "/api/requests/{id}/attachments/{attachmentId}/file": {
      get: {
        tags: ["Requests"],
        summary: "Authenticated attachment file download/preview",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
          { name: "attachmentId", in: "path", required: true, schema: { type: "string" } },
        ],
        responses: { "200": { description: "Binary file stream" } },
      },
    },
    "/api/payslips": {
      get: {
        tags: ["Payslips"],
        summary: "List payslips with period & status filters",
        responses: { "200": { description: "Paginated payslips" } },
      },
    },
    "/api/settings": {
      get: {
        tags: ["Settings"],
        summary: "Get system settings",
        responses: { "200": { description: "System settings map" } },
      },
      put: {
        tags: ["Settings"],
        summary: "Update system settings",
        responses: { "200": { description: "Updated system settings" } },
      },
    },
    "/api/settings/public": {
      get: {
        tags: ["Settings"],
        summary: "Get public branding & timezone settings",
        security: [],
        responses: { "200": { description: "Public settings" } },
      },
    },
    "/api/rbac/roles": {
      get: {
        tags: ["RBAC"],
        summary: "List roles and assigned permission counts",
        responses: { "200": { description: "Roles list" } },
      },
    },
    "/api/audit-logs": {
      get: {
        tags: ["Audit Logs"],
        summary: "List security & administrative audit logs",
        responses: { "200": { description: "Paginated audit logs" } },
      },
    },
  },
} as const;
