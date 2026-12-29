import type { Api, ApiError } from '../api.ts';
import { ScreenStore } from '../screen-state.ts';
import { codeTaken, peopleProblem, personOf, roleOf, type Fields, type People, type Person } from './people.ts';

type Held = { readonly adding: boolean };

abstract class FormStore<View> extends ScreenStore<View, Held> {
  open(adding: boolean): void {
    const now = this.state();
    if (now.kind === 'ready' && !now.busy) this.put({ adding, problem: '' });
  }

  protected async keep<Asked extends object>(asked: Asked | string, act: (asked: Asked) => Promise<void>, then: 'stay' | 'leave'): Promise<boolean> {
    if (typeof asked === 'string') {
      this.put({ problem: asked });
      return false;
    }
    return (await this.send(() => act(asked), then)) !== undefined;
  }

  protected blank(): Held {
    return { adding: false };
  }

  protected told(error: ApiError, { adding }: Held) {
    return { problem: peopleProblem(error), adding };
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

  protected read(code: string | undefined) {
    return this.#api.person(code ?? '');
  }
}
