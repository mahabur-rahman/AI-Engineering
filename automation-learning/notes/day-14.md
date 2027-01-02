# Day 14 — Local Ollama Integration

## Practice workflow

`Manual Trigger → Basic LLM Chain`

An **Ollama Chat Model** was connected to the Basic LLM Chain's Model input. The Ollama credential used the local Base URL `http://127.0.0.1:11434`; the API Key was left blank for the default local Ollama setup. The selected model was `llama3.2:3b`.

The Basic LLM Chain prompt source was set to **Define below** and first tested with:

> In one sentence, explain what a reusable n8n sub-workflow is.

The local model returned a response successfully. A second prompt asked for a Bengali answer:

> Explain in Bengali, in one sentence: What is a reusable n8n sub-workflow?

The model returned a Bengali response successfully as well. The installed model was also confirmed available from the local Ollama instance.

## Concepts practiced

- n8n can call a local Ollama server through an Ollama credential.
- For this local Linux setup, n8n reaches Ollama at `http://127.0.0.1:11434`.
- A Basic LLM Chain needs a chat model connected to its Model input.
- Set the prompt source to **Define below** when the workflow has a Manual Trigger instead of a Chat Trigger.
- A short English instruction can request an answer in Bengali from the local model.

Day 14 is complete. The workflow was tested in the local editor; no workflow export was added.
