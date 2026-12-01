import { defineBackend } from '@aws-amplify/backend';
import { RemovalPolicy, Stack } from 'aws-cdk-lib';
import {
  CorsHttpMethod,
  HttpApi,
  HttpMethod,
} from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import {
  AttributeType,
  BillingMode,
  Table,
} from 'aws-cdk-lib/aws-dynamodb';
import { auth } from './auth/resource';
import { apiFunction } from './functions/api/resource';

const backend = defineBackend({
  auth,
  apiFunction,
});

// Lock down Cognito so strangers cannot self-register for the owner Admin UI.
const { cfnUserPool } = backend.auth.resources.cfnResources;
cfnUserPool.adminCreateUserConfig = {
  allowAdminCreateUserOnly: true,
};

const dataStack = backend.createStack('bushi-books-data-stack');

// Single-table DynamoDB store (PAY_PER_REQUEST, PITR enabled) for installations,
// quotas, config, telemetry events, usage aggregates, and teacher skill logs.
const table = new Table(dataStack, 'BushiBooksTable', {
  partitionKey: { name: 'pk', type: AttributeType.STRING },
  sortKey: { name: 'sk', type: AttributeType.STRING },
  billingMode: BillingMode.PAY_PER_REQUEST,
  pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
  timeToLiveAttribute: 'ttl',
  removalPolicy: RemovalPolicy.RETAIN,
});

const lambdaFn = backend.apiFunction.resources.lambda;
table.grantReadWriteData(lambdaFn);
backend.apiFunction.addEnvironment('TABLE_NAME', table.tableName);
backend.apiFunction.addEnvironment('GEMINI_API_KEY', process.env.GEMINI_API_KEY ?? '');
backend.apiFunction.addEnvironment('GEMINI_BASE_URL', 'https://generativelanguage.googleapis.com/v1beta');

const apiStack = backend.createStack('bushi-books-api-stack');

const httpApi = new HttpApi(apiStack, 'BushiBooksHttpApi', {
  apiName: 'bushi-books-api',
  corsPreflight: {
    allowHeaders: ['content-type', 'authorization', 'if-none-match', 'x-bushi-version'],
    allowMethods: [
      CorsHttpMethod.GET,
      CorsHttpMethod.POST,
      CorsHttpMethod.PUT,
      CorsHttpMethod.DELETE,
      CorsHttpMethod.OPTIONS,
    ],
    allowOrigins: ['*'],
  },
});

const lambdaIntegration = new HttpLambdaIntegration('BushiBooksApiIntegration', lambdaFn);

// Electron app endpoints (authenticated via one-time activation code or installation bearer token)
const clientRoutes: Array<{ path: string; methods: HttpMethod[] }> = [
  { path: '/health', methods: [HttpMethod.GET] },
  { path: '/activate', methods: [HttpMethod.POST] },
  { path: '/config', methods: [HttpMethod.GET] },
  { path: '/generate', methods: [HttpMethod.POST] },
  { path: '/skills/compile', methods: [HttpMethod.POST] },
  { path: '/events', methods: [HttpMethod.POST] },
  { path: '/feedback', methods: [HttpMethod.POST] },
];

for (const route of clientRoutes) {
  httpApi.addRoutes({
    path: route.path,
    methods: route.methods,
    integration: lambdaIntegration,
  });
}

// Owner-only Admin UI endpoints (protected by Cognito User Pool JWT authorizer)
const cognitoAuthorizer = new HttpUserPoolAuthorizer(
  'OwnerCognitoAuthorizer',
  backend.auth.resources.userPool,
  {
    userPoolClients: [backend.auth.resources.userPoolClient],
  },
);

httpApi.addRoutes({
  path: '/admin/{proxy+}',
  methods: [HttpMethod.GET, HttpMethod.POST, HttpMethod.PUT, HttpMethod.DELETE],
  integration: lambdaIntegration,
  authorizer: cognitoAuthorizer,
});

backend.addOutput({
  custom: {
    apiUrl: httpApi.apiEndpoint,
    region: Stack.of(apiStack).region,
  },
});
