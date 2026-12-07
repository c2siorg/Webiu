import { AxiosError, AxiosHeaders } from 'axios';
import { isHttpNotFoundError } from './http-error.util';

describe('isHttpNotFoundError', () => {
  it('should return true for an AxiosError with status 404', () => {
    const headers = new AxiosHeaders();
    const error = new AxiosError(
      'Not Found',
      'ERR_BAD_REQUEST',
      { headers },
      undefined,
      {
        status: 404,
        statusText: 'Not Found',
        headers,
        config: { headers },
        data: {},
      },
    );

    expect(isHttpNotFoundError(error)).toBe(true);
  });

  it('should return false for non-404 HTTP errors', () => {
    expect(isHttpNotFoundError({ response: { status: 500 } })).toBe(false);
    expect(isHttpNotFoundError({ response: { status: 403 } })).toBe(false);
  });

  it('should return false for generic errors and non-object values', () => {
    expect(isHttpNotFoundError(new Error('Network failure'))).toBe(false);
    expect(isHttpNotFoundError(null)).toBe(false);
    expect(isHttpNotFoundError(undefined)).toBe(false);
    expect(isHttpNotFoundError('404')).toBe(false);
    expect(isHttpNotFoundError({ response: null })).toBe(false);
  });
});
