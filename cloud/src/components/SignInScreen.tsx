'use client';

import { useState } from 'react';
import Box from '@cloudscape-design/components/box';
import Button from '@cloudscape-design/components/button';
import Container from '@cloudscape-design/components/container';
import Form from '@cloudscape-design/components/form';
import Grid from '@cloudscape-design/components/grid';
import Header from '@cloudscape-design/components/header';
import SpaceBetween from '@cloudscape-design/components/space-between';
import TopNavigation from '@cloudscape-design/components/top-navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { CFormField, CInput } from 'react-hook-form-cloudscape';
import { AdminApiError, adminApi } from '../lib/adminApi';
import { signInSchema, type SignInInput } from '../schemas/adminForms';

export default function SignInScreen({
  onSignedIn,
  notice,
}: {
  onSignedIn: (email: string) => void;
  notice?: string;
}) {
  const [formError, setFormError] = useState<string | undefined>(notice);
  const { control, handleSubmit, formState } = useForm<SignInInput>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: '', password: '' },
    mode: 'onBlur',
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(undefined);
    try {
      const result = await adminApi.signIn(values.email, values.password);
      onSignedIn(result.email);
    } catch (error) {
      setFormError(
        error instanceof AdminApiError
          ? error.message
          : 'Could not reach the authentication service. Try again.',
      );
    }
  });

  return (
    <>
      <div id="h">
        <TopNavigation
          identity={{
            href: '#/overview',
            title: 'Bushi Books Cloud Admin · BETA',
            logo: { src: '/icon.png', alt: 'Bushi Books' },
          }}
        />
      </div>
      <Box margin={{ vertical: 'xxxl', horizontal: 'l' }}>
        <Grid
          gridDefinition={[
            { colspan: { default: 12, s: 8, m: 6, l: 4 }, offset: { default: 0, s: 2, m: 3, l: 4 } },
          ]}
        >
          <SpaceBetween size="m">
            <Container
            header={
              <Header variant="h1" description="Owner access to activations, AI routing and telemetry.">
                Sign in
              </Header>
            }
          >
            <form onSubmit={onSubmit} noValidate>
              <Form
                errorText={formError}
                errorIconAriaLabel="Sign-in error"
                actions={
                  <Button variant="primary" formAction="submit" loading={formState.isSubmitting}>
                    Sign in
                  </Button>
                }
              >
                <SpaceBetween size="l">
                  <CFormField label="Email address" name="email" control={control}>
                    <CInput
                      control={control}
                      name="email"
                      type="email"
                      inputMode="email"
                      autoComplete="username"
                      placeholder="owner@bushi.books"
                    />
                  </CFormField>
                  <CFormField label="Password" name="password" control={control}>
                    <CInput
                      control={control}
                      name="password"
                      type="password"
                      autoComplete="current-password"
                    />
                  </CFormField>
                </SpaceBetween>
              </Form>
            </form>
          </Container>
            <Box color="text-body-secondary" fontSize="body-s">
              Access is restricted to the owner allowlist configured on the deployed Amplify app.
            </Box>
          </SpaceBetween>
        </Grid>
      </Box>
    </>
  );
}