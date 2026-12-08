import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, map } from 'rxjs';

import { redactAccessCodes } from './access-codes.util';

/** Global: quita de las respuestas las claves de acceso que el usuario no debe ver. */
@Injectable()
export class AccessCodesInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    return next.handle().pipe(
      map((body) => {
        if (!body || typeof body !== 'object') return body;
        const user = req?.user?.user ?? null;
        return redactAccessCodes(body, user);
      }),
    );
  }
}
