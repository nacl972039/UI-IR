import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:flutter/material.dart';
import 'package:ui_ir_flutter_fixture/main.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('interactive form responds to submit', (tester) async {
    await tester.pumpWidget(const UiIrFlutterFixture());
    await tester.enterText(find.byType(TextField), 'research@example.test');
    await tester.tap(find.text('Submit'));
    await tester.pump();
    expect(find.text('Submitted: research@example.test'), findsOneWidget);
    print('UI_IR_BEHAVIOR_FIXTURE=pass');
  });
}
