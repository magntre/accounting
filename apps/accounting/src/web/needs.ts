import { SetMetadata } from '@nestjs/common';
import { permissionKey, type Permission } from './permissions.ts';

export const Needs = (permission: Permission) => SetMetadata(permissionKey, permission);
