/**
 * Test values shaped like secrets. They are built at run time so that no file of test/ai holds one as
 * written: `fixtures-scan.test.ts` fails if one does. None of them is a real credential.
 */

export const KEY = "sk-" + "ant-" + "test-" + "0123456789abcdefghijklmnop";
export const fakeToken = (letter: string): string => "ghp_" + letter.repeat(36);
export const LITERAL = "abcd1234" + "efgh5678ijkl";
export const NUMBER_VALUE = "123456789" + "012345";
export const DASHED_VALUE = ["abcd", "efgh", "ijkl", "mnop"].join("-");
/** Values with no token shape: the tests find them because they are in a `.env` file or are the key in use. */
export const ENV_FILE_VALUE = ["plain", "words", "here"].join("-");
export const ENV_FILE_PASSWORD = "super" + "secret" + "value";
export const UNUSUAL_KEY = ["unusual", "key", "value"].join("-");

/**
 * A line of an example file that assigns to a secret-like name. Write `~` between the name and its `:` or
 * `=`; it is removed here, so the detector sees the assignment in the test but not in this repository.
 */
export const src = (line: string): string => line.replaceAll("~", "");
