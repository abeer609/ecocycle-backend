import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import mongoose from "mongoose";
import { isDBConnected } from "../config/db.js";
import { env } from "../config/env.js";
import { User } from "../models/User.js";
import { HttpError } from "./errorHandler.js";

export type UserRole = "customer" | "operator" | "admin";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  phone?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const USER_ROLES: readonly UserRole[] = ["customer", "operator", "admin"];
const authUrl = env.BETTER_AUTH_URL.replace(/\/$/, "");
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function getJwks(): ReturnType<typeof createRemoteJWKSet> {
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${authUrl}/api/auth/jwks`));
  }
  return jwks;
}

function isUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && (USER_ROLES as readonly string[]).includes(value);
}

async function assertUserIsActive(userId: string): Promise<void> {
  if (!isDBConnected()) {
    if (env.NODE_ENV === "production") {
      throw new HttpError(503, "Authentication service is temporarily unavailable");
    }
    return;
  }

  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new HttpError(401, "Invalid authentication token");
  }

  const user = await User.findById(userId).select("banned banExpires").lean();
  if (!user) {
    throw new HttpError(401, "User account no longer exists");
  }

  const bannedUntilActive = user.banned === true && (!user.banExpires || new Date(user.banExpires).getTime() > Date.now());
  if (bannedUntilActive) {
    throw new HttpError(403, "Your account has been deactivated. Please contact an administrator.");
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw new HttpError(401, "Authentication required");
    }

    const token = header.slice("Bearer ".length).trim();
    if (!token) {
      throw new HttpError(401, "Authentication required");
    }

    const { payload } = await jwtVerify(token, getJwks(), {
      issuer: authUrl,
      audience: authUrl,
    });

    const userId = typeof payload.sub === "string" ? payload.sub : undefined;
    if (!userId || !isUserRole(payload.role)) {
      throw new HttpError(401, "Invalid authentication token");
    }

    await assertUserIsActive(userId);

    req.user = {
      id: userId,
      role: payload.role,
      email: typeof payload.email === "string" ? payload.email : "",
      name: typeof payload.name === "string" ? payload.name : "",
      phone: typeof payload.phone === "string" ? payload.phone : undefined,
    };

    next();
  } catch (error) {
    if (error instanceof HttpError) {
      next(error);
      return;
    }
    console.warn("[auth] token verification failed:", error instanceof Error ? error.message : error);
    next(new HttpError(401, "Invalid or expired authentication token"));
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new HttpError(401, "Authentication required"));
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(new HttpError(403, "You do not have permission to access this resource"));
      return;
    }
    next();
  };
}
