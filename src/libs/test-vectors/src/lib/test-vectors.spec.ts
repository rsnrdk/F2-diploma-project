import { testVectors } from './test-vectors';

describe('testVectors', () => {
  it('should work', () => {
    expect(testVectors()).toEqual('test-vectors');
  });
});
