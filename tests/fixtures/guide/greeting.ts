declare module "@unpublished/contracts" {
  interface Capabilities {
    "text.greeting": {
      greet: { input: { name: string }; output: { text: string } };
    };
  }
}

export {};
