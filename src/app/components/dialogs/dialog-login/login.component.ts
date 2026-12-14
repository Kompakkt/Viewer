import { Component, computed, inject, signal, model, OnInit } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { ButtonComponent, ButtonRowComponent, InputComponent } from '@kompakkt/komponents';
import { IUserData, IUserDataWithoutData } from '@kompakkt/common';
import {
  ExtenderPluginManager,
  type AuthSlotData,
  type AuthSlotMode,
  type ExtenderSlotEvent,
  type SsoPopupMessage,
} from '@kompakkt/plugins/extender';
import { FluentPipe } from '../../../pipes/fluent.pipe';
import { ExtenderSlotDirective } from '../../../directives/extender-slot.directive';
import { BackendService } from '../../../services/backend/backend.service';
import { form, FormField, required, submit } from '@angular/forms/signals';
import { of } from 'rxjs';

export type AuthConcern = 'login' | 'delete-annotation';

export type AuthDialogData = {
  concern: AuthConcern;
  username?: string;
  mode?: AuthSlotMode;
  strategy?: string;
};

export type AuthResultCredentials = {
  username: string;
  password: string;
  userData: IUserData | IUserDataWithoutData | undefined;
};

export type AuthResultSsoReauth = {
  ssoReauth: true;
  userData: IUserDataWithoutData | undefined;
};

export type AuthResult = AuthResultCredentials | AuthResultSsoReauth;

@Component({
  selector: 'app-login',
  templateUrl: './login.component.html',
  styleUrls: ['./login.component.scss'],
  imports: [
    FormField,
    FluentPipe,
    InputComponent,
    ButtonComponent,
    ButtonRowComponent,
    ExtenderSlotDirective,
  ],
})
export class LoginComponent implements OnInit {
  dialogRef = inject<MatDialogRef<LoginComponent>>(MatDialogRef);
  backend = inject(BackendService);
  data = inject<AuthDialogData>(MAT_DIALOG_DATA);

  concern = computed(() => this.data.concern ?? 'login');

  readonly isReauth = this.data.mode === 'reauth';
  readonly showPasswordForm =
    !this.isReauth || !this.data.strategy || this.data.strategy === 'local';
  readonly authSlotData = of<AuthSlotData | undefined>(
    this.isReauth ? { mode: 'reauth', strategy: this.data.strategy } : undefined,
  );
  hasAuthMethods = signal(false);

  readonly buttonLabel = computed(() => {
    if (this.isReauth) return 'k_login-verify-button';
    return this.concern() === 'delete-annotation'
      ? 'k_login-delete-forever-button'
      : 'k_login-title';
  });

  model = model({ username: this.data.username ?? '', password: '' });
  userdata = signal<IUserData | IUserDataWithoutData | undefined>(undefined);
  form = form(this.model, path => {
    required(path.username);
    required(path.password);
  });

  ngOnInit() {
    this.hasAuthMethods.set(ExtenderPluginManager.hasComponentsForSlot('auth-method'));
  }

  async login() {
    const data = this.form().value();
    this.dialogRef.disableClose = true;
    const success = await submit(this.form, async () => {
      const result = await this.backend
        .login(data.username, data.password)
        .catch(err => JSON.stringify(err));
      if (typeof result === 'string') {
        return {
          kind: 'serverError',
          message: result,
        };
      }
      this.userdata.set(result);
      return undefined;
    });
    this.dialogRef.disableClose = false;
    if (!success) return;
    this.dialogRef.close({ ...data, userData: this.userdata() } satisfies AuthResultCredentials);
  }

  async onSlotEvent(slotEvent: ExtenderSlotEvent) {
    const { event } = slotEvent;
    if (event.type === 'sso-login-failure') {
      console.warn('SSO authentication did not complete:', event.detail);
      return;
    }
    if (event.type !== 'sso-login-success') return;

    const detail = event.detail as SsoPopupMessage | undefined;
    if (!detail || detail.status !== 'success' || typeof detail.jwt !== 'string') return;

    // Feed the popup JWT to the jwtInterceptor, mirroring the Repo auth dialog.
    localStorage.setItem('jwt', detail.jwt);

    // The popup flow also sets a fresh auth cookie server-side; resolve the user from it.
    const userData = await this.backend.isAuthorized().catch(() => undefined);
    this.dialogRef.close({ ssoReauth: true, userData } satisfies AuthResultSsoReauth);
  }
}
