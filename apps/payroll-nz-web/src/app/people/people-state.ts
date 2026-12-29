import type { Api, ApiError } from '../api.ts';
import { ScreenStore } from '../screen-state.ts';
import { codeTaken, endOf, noEnd, paidAfterSaid, peopleProblem, personOf, roleOf, type End, type Fields, type People, type Person, type Role } from './people.ts';

export type Form = '' | 'add' | 'role' | 'details' | `end${number}`;
type Held = { readonly form: Form; readonly said: string };

abstract class FormStore<View> extends ScreenStore<View, Held> {
  open(form: Form): void {
    const now = this.state();
    if (now.kind === 'ready' && !now.busy) this.put({ form, said: '', problem: '' });
  }

  protected async keep<Asked extends object>(asked: Asked | string, act: (asked: Asked) => Promise<void>, then: 'stay' | 'leave'): Promise<boolean> {
    if (typeof asked === 'string') {
      this.put({ problem: asked });
      return false;
    }
    return (await this.send(() => act(asked), then)) !== undefined;
  }

  protected blank(): Held {
    return { form: '', said: '' };
  }

  protected told(error: ApiError, { form }: Held) {
    return { problem: peopleProblem(error), form, said: '' };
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
    return this.keep(personOf({ born, ...fields, code }), (person) => this.#api.changePerson(person), 'stay');
  }

  recordEnd(role: Role, fields: Fields): Promise<void> {
    return this.#end(endOf(this.#code, role, fields));
  }

  removeEnd(role: Role): Promise<void> {
    return this.#end(noEnd(this.#code, role));
  }

  async #end(asked: End | string): Promise<void> {
    let said = '';
    const kept = await this.keep(asked, async (end) => {
      const paid = await this.#api.recordEnd(end);
      if (end.end !== null) said = paidAfterSaid(end.end, paid, new Date().getFullYear());
    }, 'stay');
    if (kept && said) this.put({ said, problem: '' });
  }

  protected read(code: string | undefined) {
    return this.#api.person(code ?? '');
  }
}
