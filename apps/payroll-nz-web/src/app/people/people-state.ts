import type { Api, ApiError } from '../api.ts';
import { ScreenStore } from '../screen-state.ts';
import { codeTaken, endOf, noEnd, peopleProblem, personOf, roleOf, type End, type Fields, type NewPerson, type People, type Person, type Role, type TouchedRun } from './people.ts';

export type Form = '' | 'add' | 'role' | 'details' | `end${number}`;
export type Confirm = { readonly person: NewPerson; readonly runs: readonly TouchedRun[] };
type Held = { readonly form: Form; readonly confirm?: Confirm };

abstract class FormStore<View> extends ScreenStore<View, Held> {
  open(form: Form): void {
    const now = this.state();
    if (now.kind === 'ready' && !now.busy) this.put({ form, problem: '', confirm: undefined });
  }

  protected async keep<Asked extends object>(asked: Asked | string, act: (asked: Asked) => Promise<void>, then: 'stay' | 'leave'): Promise<boolean> {
    if (typeof asked === 'string') {
      this.put({ problem: asked });
      return false;
    }
    return (await this.send(() => act(asked), then)) !== undefined;
  }

  protected blank(): Held {
    return { form: '' };
  }

  protected told(error: ApiError, { form }: Held) {
    return { problem: peopleProblem(error), form };
  }
}

export class PeopleStore extends FormStore<People> {
  readonly #api: Api;

  constructor(api: Api) {
    super();
    this.#api = api;
  }

  async add(fields: Fields): Promise<string | undefined> {
    const read = personOf(fields);
    const now = this.state();
    const taken = typeof read !== 'string' && now.kind === 'ready' ? codeTaken(now.view.people, read.code) : undefined;
    const asked = taken ?? read;
    const added = await this.keep(asked, (person) => this.#api.addPerson(person), 'leave');
    return added && typeof asked !== 'string' ? asked.code : undefined;
  }

  protected read() {
    return this.#api.people();
  }
}

export class PersonStore extends FormStore<Person> {
  readonly #api: Api;
  #code = '';

  constructor(api: Api) {
    super();
    this.#api = api;
  }

  show(code: string): Promise<void> {
    this.#code = code;
    return this.load(code);
  }

  addRole(fields: Fields): Promise<boolean> {
    return this.keep(roleOf(this.#code, fields), (role) => this.#api.addEmployment(role), 'stay');
  }

  change(fields: Fields): Promise<boolean> {
    const now = this.state();
    if (now.kind !== 'ready') return Promise.resolve(false);
    const { code, born } = now.view;
    const read = personOf({ born, ...fields, code });
    if (typeof read !== 'string' && read.born !== born) return this.#changeBorn(read);
    return this.keep(read, (person) => this.#api.changePerson(person), 'stay');
  }

  confirmBorn(): Promise<boolean> {
    const now = this.state();
    if (now.kind !== 'ready' || !now.confirm) return Promise.resolve(false);
    const { person, runs } = now.confirm;
    return this.keep(person, (asked) => this.#api.changePerson({ ...asked, seen: runs.map(({ run }) => run) }), 'stay');
  }

  async #changeBorn(person: NewPerson): Promise<boolean> {
    const asked = await this.send(() => this.#api.touchedByBirth(person.code, person.born), 'leave');
    if (!asked) return false;
    if (asked.made.length) {
      this.put({ problem: '', busy: false, confirm: { person, runs: asked.made } });
      return false;
    }
    this.put({ problem: '', busy: false });
    return this.keep(person, (all) => this.#api.changePerson(all), 'stay');
  }

  recordEnd(role: Role, fields: Fields): Promise<boolean> {
    return this.#end(endOf(this.#code, role, fields));
  }

  removeEnd(role: Role): Promise<boolean> {
    return this.#end(noEnd(this.#code, role));
  }

  #end(asked: End | string): Promise<boolean> {
    return this.keep(asked, (end) => this.#api.recordEnd(end), 'stay');
  }

  protected read(code: string | undefined) {
    return this.#api.person(code ?? '');
  }
}
