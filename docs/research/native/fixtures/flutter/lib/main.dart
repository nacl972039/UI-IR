import 'package:flutter/material.dart';

void main() => runApp(const UiIrFlutterFixture());

class UiIrFlutterFixture extends StatelessWidget {
  const UiIrFlutterFixture({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'UI-IR Flutter Fixture',
      home: const UiIrFormPage(),
    );
  }
}

class UiIrFormPage extends StatefulWidget {
  const UiIrFormPage({super.key});

  @override
  State<UiIrFormPage> createState() => _UiIrFormPageState();
}

class _UiIrFormPageState extends State<UiIrFormPage> {
  final _emailController = TextEditingController();
  bool _submitted = false;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('UI-IR Interactive Form')),
      body: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(identifier: 'form-email', textField: true, child: TextField(controller: _emailController, decoration: const InputDecoration(labelText: 'Email'))),
            const SizedBox(height: 16),
            Semantics(identifier: 'form-submit', button: true, child: ElevatedButton(onPressed: () => setState(() => _submitted = true), child: const Text('Submit'))),
            if (_submitted) Text('Submitted: ${_emailController.text}'),
          ],
        ),
      ),
    );
  }

  @override
  void dispose() {
    _emailController.dispose();
    super.dispose();
  }
}
